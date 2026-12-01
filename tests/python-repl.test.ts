import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PythonReplManager } from '../agent/python-repl.ts';

test('Python REPL timeout terminates the kernel before a fresh namespace starts', async () => {
 const cwd = await mkdtemp(join(tmpdir(), 'evopilot-python-repl-timeout-'));
 const interpreter = process.env.EVOPILOT_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
 const repl = new PythonReplManager(interpreter);
 try {
  await assert.rejects(repl.execute('session-timeout', cwd, 'while True: pass', 1_000), /Python REPL cell exceeded its 1000 ms timeout/);
  const result = await repl.execute('session-timeout', cwd, 'print("value" in globals())');
  assert.equal(result.stdout.trim(), 'False');
 } finally {
  await repl.closeAll();
  await rm(cwd, { recursive: true });
 }
});
