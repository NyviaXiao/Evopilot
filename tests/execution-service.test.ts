import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { availableParallelism } from 'node:os';
import { afterEach, mock, test } from 'node:test';
import { ExecutionService } from '../execution/service.ts';
import { Registry } from '../scientific/registry.ts';
import type { ExecutionSpec, Job } from '../contracts/index.ts';

const tempDirs: string[] = [];
const cleanups: Array<() => void | Promise<void>> = [];

async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'evopilot-execution-'));
  tempDirs.push(dir);
  return dir;
}

async function waitForJob(service: ExecutionService, id: string) {
  const deadline = Date.now() + 15_000;
  let job: Job = service.get(id);
  while (job.status === 'pending' || job.status === 'running') {
    if (Date.now() > deadline) throw new Error(`Job ${id} did not finish in time`);
    await delay(25);
    job = service.get(id);
  }
  return job;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true,maxRetries:10,retryDelay:100 })));
});

test('detached job is idempotent, survives service restart, and stores logs and receipt', async () => {
  const dir = await tempDir();
  const registry = new Registry(dir);
  cleanups.push(() => registry.close());
  const project = registry.createProject('execution test');
  const service = new ExecutionService(registry);
  cleanups.push(() => service.close());
  const counterPath = path.join(project.workspace, 'runs', 'counter.txt');
  const spec: ExecutionSpec = {
    projectId: project.id,
    command: process.execPath,
    args: ['-e', "const fs=require('node:fs');fs.mkdirSync('runs',{recursive:true});fs.appendFileSync('runs/counter.txt','x');process.stdout.write('x'.repeat(70*1024));console.log('worker-complete:'+process.env.OMP_NUM_THREADS)"],
    cwd: project.workspace,
    cpus: 1,
    idempotencyKey: 'single-run',
  };

  const first = await service.submit(spec);
  const repeated = await service.submit(spec);
  assert.equal(repeated.id, first.id);
  const finished = await waitForJob(service, first.id);
  assert.equal(finished.status, 'succeeded');
  const logs = await service.logs(first.id);
  assert.ok(logs.startsWith('[... truncated; last 65536 bytes ...]\n'));
  assert.ok(logs.endsWith('worker-complete:1\n'));
  assert.ok((await readFile(finished.logPath, 'utf8')).length > 65_536);
  const receipt = JSON.parse(await readFile(finished.receiptPath, 'utf8'));
  assert.equal(receipt.exitCode, 0);
  assert.equal(await readFile(counterPath, 'utf8'), 'x');

  await service.close();
  const reopenedRegistry = new Registry(dir);
  cleanups.push(() => reopenedRegistry.close());
  const delivered: number[] = [];
  const reopenedService = new ExecutionService(reopenedRegistry, (event) => { delivered.push(event.id); });
  cleanups.push(() => reopenedService.close());
  await reopenedService.reconcile();
  assert.equal(reopenedService.get(first.id).status, 'succeeded');
  assert.equal(await readFile(counterPath, 'utf8'), 'x');
  assert.equal(delivered.length, 1);
});

test('CPU allocation rejects work beyond the host budget and memory requests fail explicitly', async () => {
  const dir = await tempDir();
  const registry = new Registry(dir);
  cleanups.push(() => registry.close());
  const project = registry.createProject('resource allocation test');
  const service = new ExecutionService(registry);
  cleanups.push(() => service.close());
  const job = await service.submit({
    projectId: project.id,
    command: process.execPath,
    args: ['-e', 'setInterval(()=>{},1000)'],
    cwd: project.workspace,
    cpus: availableParallelism(),
    idempotencyKey: 'reserve-host-cpus',
  });
  assert.equal(service.resourceEnforcement.cpus, 'cooperative-only');
  await assert.rejects(service.submit({
    projectId: project.id,
    command: process.execPath,
    args: ['-e', 'console.log("should-not-run")'],
    cwd: project.workspace,
    cpus: 1,
    idempotencyKey: 'exceed-host-budget',
  }), /available job allocation/);
  await assert.rejects(service.submit({
    projectId: project.id,
    command: process.execPath,
    args: ['-e', 'console.log("should-not-run")'],
    cwd: project.workspace,
    cpus: 1,
    memoryMb: 512,
    idempotencyKey: 'unsupported-memory',
  }), /memoryMb is unsupported/);
  assert.equal((await service.cancel(job.id)).status, 'cancelled');
});

test('cancellation stops the job process tree and writes a cancelled receipt', async () => {
  const dir = await tempDir();
  const registry = new Registry(dir);
  cleanups.push(() => registry.close());
  const project = registry.createProject('cancel test');
  const service = new ExecutionService(registry);
  cleanups.push(() => service.close());
  const spec: ExecutionSpec = {
    projectId: project.id,
    command: process.execPath,
    args: ['-e', "const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log('CHILD:'+c.pid);setInterval(()=>{},1000)"],
    cwd: project.workspace,
    cpus: 1,
    idempotencyKey: 'cancel-run',
  };

  const job = await service.submit(spec);
  const deadline = Date.now() + 10_000;
  let childPid: number | undefined;
  while (Date.now() < deadline && childPid === undefined) {
    const log = await service.logs(job.id);
    const match = log.match(/CHILD:(\d+)/);
    if (match) childPid = Number(match[1]);
    else await delay(25);
  }
  assert.ok(childPid, 'job should report the child process before cancellation');

  const cancelled = await service.cancel(job.id);
  const receipt = JSON.parse(await readFile(cancelled.receiptPath, 'utf8'));
  assert.equal(cancelled.status, 'cancelled', JSON.stringify({ receipt, workerPid: registry.getWorkerPid(job.id), log: await service.logs(job.id) }));
  assert.equal(receipt.status, 'cancelled', JSON.stringify({ receipt, workerPid: registry.getWorkerPid(job.id), log: await service.logs(job.id) }));
  assert.throws(() => process.kill(childPid!, 0));
});

test('receipt committed during a worker identity probe remains authoritative', async () => {
  const dir = await tempDir();
  const registry = new Registry(dir);
  cleanups.push(() => registry.close());
  const project = registry.createProject('receipt probe race');
  const service = new ExecutionService(registry);
  cleanups.push(() => service.close());
  const receiptPath = path.join(dir, 'jobs', 'probe.receipt.json');
  const { job } = registry.createJob({ projectId: project.id, command: process.execPath, args: [], cpus: 1, idempotencyKey: 'probe-race' }, { logPath: path.join(dir, 'jobs', 'probe.log'), receiptPath });
  writeFileSync(path.join(dir, 'jobs', `${job.id}.execution.json`), JSON.stringify({ mode: 'trusted-dedicated', workspace: project.workspace, sharedReadOnlyRoots: [] }));
  registry.setWorkerPid(job.id, process.pid, 'fixture-worker-identity');
  const receipt = { status: 'cancelled' as const, finishedAt: new Date().toISOString(), exitCode: 1 };
  // The worker commits while the OS probe is in progress, then exits before it returns.
  const probe = mock.method(service as unknown as { readProcessIdentity(pid: number): string | undefined }, 'readProcessIdentity', () => {
    writeFileSync(receiptPath, JSON.stringify(receipt));
    registry.finishJob(job.id, receipt);
    return undefined;
  });
  try {
    assert.equal(service.get(job.id).status, 'cancelled');
    assert.deepEqual(JSON.parse(await readFile(receiptPath, 'utf8')), receipt);
  } finally {
    probe.mock.restore();
  }
});
