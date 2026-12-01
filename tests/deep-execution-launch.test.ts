import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { Job } from '../contracts/index.ts';
import { ExecutionService } from '../execution/service.ts';
import { Registry } from '../scientific/registry.ts';

test('parallel identical submits preserve the detached worker launch window', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'evopilot-launch-'));
  const registry = new Registry(dataDir);
  const project = registry.createProject('parallel launch');
  const service = new ExecutionService(registry, undefined, { mode: 'trusted-dedicated' });
  try {
    const counter = path.join(project.workspace, 'runs.txt');
    const spec = {
      projectId: project.id,
      command: process.execPath,
      args: ['-e', "require('node:fs').appendFileSync('runs.txt','x')"],
      cwd: project.workspace,
      cpus: 1,
      idempotencyKey: 'parallel-identical-submit',
    };
    const [first, repeated] = await Promise.all([service.submit(spec), service.submit(spec)]);
    assert.equal(first.id, repeated.id);
    const deadline = Date.now() + 10_000;
    let finished: Job = service.get(first.id);
    while (finished.status === 'pending' || finished.status === 'running') {
      if (Date.now() > deadline) throw new Error('Detached job did not finish');
      await delay(20);
      finished = service.get(first.id);
    }
    const logs=finished.status==='succeeded'?'':await service.logs(first.id);
    assert.equal(finished.status, 'succeeded', `${finished.status}: ${finished.error ?? 'no job error recorded'}\n${logs}`);
    assert.equal(await readFile(counter, 'utf8'), 'x');
  } finally {
    await service.close();
    registry.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
