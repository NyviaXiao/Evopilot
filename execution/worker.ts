import { spawn } from 'node:child_process';
import { closeSync, renameSync, writeFileSync, openSync } from 'node:fs';
import type { JobStatus } from '../contracts/index.ts';
import { Registry } from '../scientific/registry.ts';

type Receipt = {
  status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled'>;
  finishedAt: string;
  exitCode: number | null;
  signal?: string | null;
  error?: string;
};

const [dataDir, jobId] = process.argv.slice(2);
if (!dataDir || !jobId) throw new Error('Worker requires a data directory and job id');

const registry = new Registry(dataDir);
const job = registry.getJob(jobId);
registry.setWorkerPid(jobId, process.pid);

if (registry.isCancelRequested(jobId)) {
  await finish({ status: 'cancelled', finishedAt: new Date().toISOString(), exitCode: null });
} else {
  const logFd = openSync(job.logPath, 'a');
  const child = spawn(job.spec.command, job.spec.args, {
    cwd: job.spec.cwd,
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      OMP_NUM_THREADS: String(job.spec.cpus),
      OPENBLAS_NUM_THREADS: String(job.spec.cpus),
      MKL_NUM_THREADS: String(job.spec.cpus),
      NUMEXPR_NUM_THREADS: String(job.spec.cpus),
    },
    stdio: ['ignore', logFd, logFd],
    windowsHide: true,
  });
  closeSync(logFd);

  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (error) {
    await finish({
      status: 'failed',
      finishedAt: new Date().toISOString(),
      exitCode: null,
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  }

  if (child.pid !== undefined) {
    registry.setJobRunning(jobId, child.pid);
    const [exitCode, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve) => {
      child.once('close', (code, closeSignal) => resolve([code, closeSignal]));
    });
    const cancelled = registry.isCancelRequested(jobId);
    await finish({
      status: cancelled ? 'cancelled' : exitCode === 0 ? 'succeeded' : 'failed',
      finishedAt: new Date().toISOString(),
      exitCode,
      signal,
      ...(cancelled || exitCode === 0 ? {} : { error: `Execution exited with code ${exitCode ?? signal}` }),
    });
  }
}

registry.close();

function finish(receipt: Receipt) {
  const temporaryPath = `${job.receiptPath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(receipt));
  renameSync(temporaryPath, job.receiptPath);
  registry.finishJob(jobId, receipt);
}
