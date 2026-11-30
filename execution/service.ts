import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { availableParallelism } from 'node:os';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { AgentEvent, ExecutionSpec, Job, JobStatus } from '../contracts/index.ts';
import { Registry, stableJobId } from '../scientific/registry.ts';
import { resolveWorkspacePath } from '../scientific/workspace.ts';
import { killProcessTree } from './process-tree.ts';

type CompletionCallback = (event: AgentEvent) => void | Promise<void>;
type Receipt = {
  status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled' | 'unknown'>;
  finishedAt: string;
  exitCode: number | null;
  signal?: string | null;
  error?: string;
};

const terminalStatuses = new Set<JobStatus>(['succeeded', 'failed', 'cancelled', 'unknown']);
const maxLogBytes = 64 * 1024;

export class ExecutionService {
  readonly resourceEnforcement = { cpus: 'cooperative-only', memory: 'unsupported', filesystem: 'unsupported', network: 'unsupported' } as const;
  private readonly jobsDir: string;
  private readonly watcher: FSWatcher;
  private readonly delivering = new Set<number>();
  private readonly registry: Registry;
  private readonly onComplete?: CompletionCallback;

  constructor(registry: Registry, onComplete?: CompletionCallback) {
    this.registry = registry;
    this.onComplete = onComplete;
    this.jobsDir = path.join(registry.dataDir, 'jobs');
    mkdirSync(this.jobsDir, { recursive: true });
    this.watcher = watch(this.jobsDir, (_event, filename) => {
      if (filename?.toString().endsWith('.receipt.json')) this.reconcile();
    });
  }

  close() {
    this.watcher.close();
  }

  async submit(spec: ExecutionSpec): Promise<Job> {
    if (!spec.command.trim()) throw new Error('Execution command is required');
    if (!spec.idempotencyKey.trim()) throw new Error('Execution idempotencyKey is required');
    if (!Number.isSafeInteger(spec.cpus) || spec.cpus < 1) throw new Error('Execution cpus must be a positive integer');
    if (spec.memoryMb !== undefined) throw new Error('memoryMb is unsupported by this execution adapter');
    if (spec.cpus > availableParallelism()) throw new Error(`Execution requests ${spec.cpus} CPUs; host reports ${availableParallelism()}`);

    const project = this.registry.getProject(spec.projectId);
    const cwd = resolveWorkspacePath(project.workspace, spec.cwd ?? project.workspace);
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`Execution cwd is not a workspace directory: ${cwd}`);
    const normalizedSpec: ExecutionSpec = {
      ...spec,
      cwd,
      ...(spec.inputs ? { inputs: spec.inputs.map((input) => resolveWorkspacePath(project.workspace, path.resolve(cwd, input))) } : {}),
      ...(spec.outputs ? { outputs: spec.outputs.map((output) => resolveWorkspacePath(project.workspace, path.resolve(cwd, output))) } : {}),
    };
    const id = stableJobId(spec.projectId, spec.idempotencyKey);
    const logPath = path.join(this.jobsDir, `${id}.log`);
    const receiptPath = path.join(this.jobsDir, `${id}.receipt.json`);
    const existing = this.registry.findJobByIdempotency(spec.projectId, spec.idempotencyKey);
    if (!existing) {
      const allocated = this.registry.listActiveJobs().reduce((sum, active) => sum + active.spec.cpus, 0);
      if (allocated + spec.cpus > availableParallelism()) throw new Error('Requested CPUs exceed the available job allocation');
    }
    const { job, created } = this.registry.createJob(normalizedSpec, { logPath, receiptPath });
    if (!created) {
      this.reconcile();
      return this.registry.getJob(job.id);
    }

    writeFileSync(logPath, '');
    const worker = fileURLToPath(new URL('./worker.ts', import.meta.url));
    const child = spawn(process.execPath, ['--experimental-strip-types', worker, this.registry.dataDir, job.id], {
      cwd: project.workspace,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } catch (error) {
      const receipt: Receipt = {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        exitCode: null,
        error: `Could not start execution worker: ${error instanceof Error ? error.message : String(error)}`,
      };
      writeReceipt(receiptPath, receipt);
      this.registry.finishJob(job.id, receipt);
      throw error;
    }
    this.registry.setWorkerPid(job.id, child.pid!);
    child.unref();
    return this.registry.getJob(job.id);
  }

  get(id: string) {
    this.reconcileJob(id);
    this.deliverOutbox();
    return this.registry.getJob(id);
  }

  async logs(id: string) {
    const file = await open(this.registry.getJob(id).logPath, 'r');
    try {
      const { size } = await file.stat();
      const start = Math.max(0, size - maxLogBytes);
      const buffer = Buffer.alloc(size - start);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      const log = buffer.subarray(0, bytesRead).toString('utf8');
      return start === 0 ? log : `[... truncated; last ${maxLogBytes} bytes ...]\n${log}`;
    } finally {
      await file.close();
    }
  }

  async cancel(id: string): Promise<Job> {
    let job = this.registry.getJob(id);
    if (terminalStatuses.has(job.status)) return job;
    this.registry.setCancelRequested(id);

    const deadline = Date.now() + 12_000;
    let sentKill = false;
    let sentForce = false;
    let killSentAt = 0;
    while (Date.now() < deadline) {
      this.reconcileJob(id);
      job = this.registry.getJob(id);
      if (terminalStatuses.has(job.status)) {
        const workerPid = this.registry.getWorkerPid(id);
        if (workerPid === undefined || !isPidAlive(workerPid)) return job;
        await delay(25);
        continue;
      }
      if (!sentKill && job.pid !== undefined) {
        try {
          killProcessTree(job.pid);
        } catch (error) {
          if (isPidAlive(job.pid)) throw error;
        }
        sentKill = true;
        killSentAt = Date.now();
      } else if (sentKill && !sentForce && process.platform !== 'win32' && Date.now() - killSentAt > 1_000 && job.pid !== undefined) {
        try {
          killProcessTree(job.pid, true);
        } catch (error) {
          if (isPidAlive(job.pid)) throw error;
        }
        sentForce = true;
      }
      await delay(25);
    }
    throw new Error(`Timed out waiting for job cancellation: ${id}`);
  }

  reconcile() {
    for (const job of this.registry.listActiveJobs()) this.reconcileJob(job.id);
    this.deliverOutbox();
    return this.registry.listProjects().flatMap((project) => this.registry.listJobs(project.id));
  }

  private reconcileJob(id: string) {
    let job = this.registry.getJob(id);
    if (terminalStatuses.has(job.status)) return job;

    if (existsSync(job.receiptPath)) {
      this.registry.finishJob(id, readReceipt(job.receiptPath));
      return this.registry.getJob(id);
    }

    const workerPid = this.registry.getWorkerPid(id);
    if (workerPid === undefined || !isPidAlive(workerPid)) {
      const receipt: Receipt = {
        status: 'unknown',
        finishedAt: new Date().toISOString(),
        exitCode: null,
        error: 'Execution worker disappeared before writing an exit receipt; job was not relaunched.',
      };
      writeReceipt(job.receiptPath, receipt);
      this.registry.finishJob(id, receipt);
      job = this.registry.getJob(id);
    }
    return job;
  }

  private deliverOutbox() {
    if (!this.onComplete) return;
    for (const event of this.registry.getPendingOutbox()) {
      if (this.delivering.has(event.id)) continue;
      this.delivering.add(event.id);
      const result = this.onComplete(event);
      if (result instanceof Promise) {
        void result.then(() => {
          this.registry.markOutboxDelivered(event.id);
          this.delivering.delete(event.id);
        }, (error: unknown) => {
          this.delivering.delete(event.id);
          throw error;
        });
      } else {
        this.registry.markOutboxDelivered(event.id);
        this.delivering.delete(event.id);
      }
    }
  }
}

function isPidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw error;
  }
}

function readReceipt(receiptPath: string): Receipt {
  const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Receipt;
  if (!terminalStatuses.has(receipt.status) || typeof receipt.finishedAt !== 'string' || !(typeof receipt.exitCode === 'number' || receipt.exitCode === null)) {
    throw new Error(`Invalid execution receipt: ${receiptPath}`);
  }
  return receipt;
}

function writeReceipt(receiptPath: string, receipt: Receipt) {
  const temporaryPath = `${receiptPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(receipt));
  renameSync(temporaryPath, receiptPath);
}
