import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killProcessTree } from '../execution/process-tree.ts';

const RUNNER_PATH = fileURLToPath(new URL('./python-repl-runner.py', import.meta.url));
const START_TIMEOUT_MS = 10_000;
const CLOSE_TIMEOUT_MS = 1_000;
const DEFAULT_CELL_TIMEOUT_MS = 120_000;

export interface PythonCellResult {
 stdout: string;
 stderr: string;
 error?: string;
}

type PythonReply = { type: 'result'; id: string; stdout: string; stderr: string; error: string | null };
type PendingReply = { resolve(reply: PythonReply): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class PythonKernel {
 private readonly child: ChildProcessWithoutNullStreams;
 private readonly ready: Promise<void>;
 private resolveReady!: () => void;
 private rejectReady!: (error: Error) => void;
 private readonly exited: Promise<void>;
 private resolveExited!: () => void;
 private readonly pending = new Map<string, PendingReply>();
 private outputBuffer = '';
 private stderrTail = '';
 private dead = false;
 private closing = false;
 private terminating = false;
 private cleanupFailure: Error | undefined;
 private queue: Promise<void> = Promise.resolve();

 private constructor(readonly cwd: string, interpreter: string, runner: string) {
  this.ready = new Promise<void>((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
  this.exited = new Promise<void>((resolve) => { this.resolveExited = resolve; });
  this.child = spawn(interpreter, ['-u', '-c', runner], {
   cwd,
   env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' },
   detached: process.platform !== 'win32',
   stdio: ['pipe', 'pipe', 'pipe'],
   windowsHide: true,
  });
  this.child.stdout.setEncoding('utf8');
  this.child.stdout.on('data', (chunk: string) => this.readFrames(chunk));
  this.child.stderr.setEncoding('utf8');
  this.child.stderr.on('data', (chunk: string) => { this.stderrTail = `${this.stderrTail}${chunk}`.slice(-8_192); });
  this.child.once('error', (error) => this.fail(error));
  this.child.once('close', (code, signal) => {
   if (!this.closing && !this.terminating && !this.dead) this.fail(new Error(`Python REPL exited (${signal ?? code ?? 'unknown'}).${this.stderrTail ? `\n${this.stderrTail}` : ''}`));
   else if (this.pending.size) this.rejectPending(new Error(`Python REPL exited before replying (${signal ?? code ?? 'unknown'}).`));
   this.dead = true;
   this.terminating = false;
   this.resolveExited();
  });
 }

 static async start(cwd: string, interpreter: string): Promise<PythonKernel> {
  const runner = await readFile(RUNNER_PATH, 'utf8');
  const kernel = new PythonKernel(resolve(cwd), interpreter, runner);
  let timer: ReturnType<typeof setTimeout>;
  try {
   await Promise.race([
    kernel.ready,
    new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`Python REPL did not start within ${START_TIMEOUT_MS} ms.`)), START_TIMEOUT_MS); }),
   ]);
   return kernel;
  } catch (error) {
   try { await kernel.terminate(); }
   catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Python REPL startup failed and its process tree could not be cleaned up.'); }
   throw error;
  } finally {
   clearTimeout(timer!);
  }
 }

 execute(code: string, timeoutMs: number): Promise<PythonCellResult> {
  return this.serialized(async () => {
   const reply = await this.request({ action: 'execute', code }, timeoutMs);
   return { stdout: reply.stdout, stderr: reply.stderr, ...(reply.error ? { error: reply.error } : {}) };
  });
 }

 async close(): Promise<void> {
  await this.serialized(async () => {
   if (this.dead) return;
   if (this.terminating) { await this.exited; return; }
   this.closing = true;
   let failure: Error | undefined;
   if (!this.cleanupFailure) {
    try { await this.request({ action: 'close' }, CLOSE_TIMEOUT_MS); }
    catch (error) { failure = error instanceof Error ? error : new Error(String(error)); }
   }
   if (!this.dead && this.terminating) await this.exited;
   else if (!this.dead) {
    try { this.killTree(true); }
    catch (error) {
     const cleanupError = error instanceof Error ? error : new Error(String(error));
     failure = failure ? new AggregateError([failure, cleanupError], 'Python REPL request and process-tree cleanup failed.') : cleanupError;
     this.cleanupFailure = failure;
    }
    if (!failure) {
     this.cleanupFailure = undefined;
     this.terminating = true;
     await this.exited;
    }
   }
   this.child.stdin.end();
   if (failure) throw failure;
  });
 }

 get alive() { return !this.dead && this.child.exitCode === null && this.child.signalCode === null; }
 get isTerminating() { return this.terminating; }
 get failure() { return this.cleanupFailure; }
 waitForExit() { return this.exited; }

 private async serialized<T>(work: () => Promise<T>): Promise<T> {
  const previous = this.queue;
  let release!: () => void;
  this.queue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try { return await work(); }
  finally { release(); }
 }

 private request(request: { action: 'execute'; code: string } | { action: 'close' }, timeoutMs: number): Promise<PythonReply> {
  if (this.dead || this.terminating || this.cleanupFailure) return Promise.reject(this.cleanupFailure ?? new Error('Python REPL process is not running.'));
  const id = randomUUID();
  return new Promise<PythonReply>((resolve, reject) => {
   const timer = setTimeout(() => {
    const error = new Error(`Python REPL cell exceeded its ${timeoutMs} ms timeout; its in-memory session was terminated.`);
    this.fail(error);
   }, timeoutMs);
   this.pending.set(id, { resolve, reject, timer });
   this.child.stdin.write(`${JSON.stringify({ id, ...request })}\n`, 'utf8', (error) => {
    if (error) this.fail(error);
   });
  });
 }

 private readFrames(chunk: string) {
  this.outputBuffer += chunk;
  while (true) {
   const newline = this.outputBuffer.indexOf('\n');
   if (newline < 0) return;
   const line = this.outputBuffer.slice(0, newline);
   this.outputBuffer = this.outputBuffer.slice(newline + 1);
   if (!line) continue;
   let frame: unknown;
   try { frame = JSON.parse(line); }
   catch (error) { this.fail(new Error(`Invalid Python REPL protocol frame: ${String(error)}`)); return; }
   if (!record(frame)) { this.fail(new Error('Python REPL protocol frame must be an object.')); return; }
   if (frame.type === 'ready') { this.resolveReady(); continue; }
   if (frame.type !== 'result' || typeof frame.id !== 'string' || typeof frame.stdout !== 'string' || typeof frame.stderr !== 'string' || (frame.error !== null && typeof frame.error !== 'string')) {
    this.fail(new Error('Invalid Python REPL response frame.'));
    return;
   }
   const pending = this.pending.get(frame.id);
   if (!pending) { this.fail(new Error(`Unexpected Python REPL response ID: ${frame.id}`)); return; }
   clearTimeout(pending.timer);
   this.pending.delete(frame.id);
   pending.resolve(frame as PythonReply);
  }
 }

 private fail(error: Error) {
  if (this.dead || this.terminating) return;
  let failure = error;
  try {
   this.killTree(true);
   this.terminating = true;
  }
  catch (cleanupError) {
   failure = new AggregateError([error, cleanupError], 'Python REPL failed and its process tree could not be terminated.');
   this.cleanupFailure = failure;
  }
  this.rejectReady(failure);
  this.rejectPending(failure);
 }

 async terminate(): Promise<void> {
  if (this.dead) return;
  if (this.terminating) { await this.exited; return; }
  this.closing = true;
  this.rejectPending(new Error('Python REPL process closed with the runtime.'));
  try {
   this.killTree(true);
   this.terminating = true;
   this.cleanupFailure = undefined;
  } catch (error) {
   this.cleanupFailure = new AggregateError([this.cleanupFailure, error].filter((item): item is Error => item instanceof Error), 'Python REPL process tree could not be terminated.');
   throw this.cleanupFailure;
  }
  this.child.stdin.end();
  await this.exited;
 }

 private rejectPending(error: Error) {
  for (const pending of this.pending.values()) {
   clearTimeout(pending.timer);
   pending.reject(error);
  }
  this.pending.clear();
 }

 private killTree(force: boolean) {
  if (this.child.pid === undefined || this.child.exitCode !== null || this.child.signalCode !== null) return;
  killProcessTree(this.child.pid, force);
 }
}

export class PythonReplManager {
 private readonly sessions = new Map<string, Promise<PythonKernel>>();
 private stopping = false;

 constructor(private readonly interpreter: string) {}

 async execute(conversationId: string, cwd: string, code: string, timeoutMs = DEFAULT_CELL_TIMEOUT_MS): Promise<PythonCellResult> {
  if (this.stopping) throw new Error('Python REPL manager is closing.');
  const kernel = await this.kernelFor(conversationId, cwd);
  try { return await kernel.execute(code, timeoutMs); }
  catch (error) {
   if (!kernel.alive) this.sessions.delete(conversationId);
   throw error;
  }
 }

 async reset(conversationId: string): Promise<boolean> {
  if (this.stopping) throw new Error('Python REPL manager is closing.');
  const existing = this.sessions.get(conversationId);
  if (!existing) return false;
  const kernel = await existing;
  await kernel.close();
  if (this.sessions.get(conversationId) === existing) this.sessions.delete(conversationId);
  return true;
 }

 async close(conversationId: string): Promise<boolean> {
  if (this.stopping) throw new Error('Python REPL manager is closing.');
  const existing = this.sessions.get(conversationId);
  if (!existing) return false;
  const kernel = await existing;
  await kernel.close();
  if (this.sessions.get(conversationId) === existing) this.sessions.delete(conversationId);
  return true;
 }

 async closeAll(): Promise<void> {
  this.stopping = true;
  const sessions = [...this.sessions.entries()];
  const results = await Promise.allSettled(sessions.map(async ([conversationId, session]) => {
   await (await session).terminate();
   if (this.sessions.get(conversationId) === session) this.sessions.delete(conversationId);
  }));
  const failures = results.flatMap((result) => result.status === 'rejected' ? [result.reason instanceof Error ? result.reason : new Error(String(result.reason))] : []);
  if (failures.length) throw new AggregateError(failures, 'One or more Python REPL processes could not be closed.');
 }

 private async kernelFor(conversationId: string, cwd: string): Promise<PythonKernel> {
  if (this.stopping) throw new Error('Python REPL manager is closing.');
  const existing = this.sessions.get(conversationId);
  if (existing) {
   const kernel = await existing;
   if (kernel.failure) throw kernel.failure;
   if (kernel.isTerminating) await kernel.waitForExit();
   if (kernel.alive) {
    if (kernel.cwd !== resolve(cwd)) throw new Error('A Python REPL session cannot move to a different workspace.');
    return kernel;
   }
   this.sessions.delete(conversationId);
  }
  const opening = PythonKernel.start(cwd, this.interpreter);
  this.sessions.set(conversationId, opening);
  try { return await opening; }
  catch (error) {
   if (this.sessions.get(conversationId) === opening) this.sessions.delete(conversationId);
   throw error;
  }
 }
}
