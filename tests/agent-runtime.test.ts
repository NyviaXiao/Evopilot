import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { AgentServices } from '../contracts/index.ts';
import { createAgentRuntime } from '../agent/runtime.ts';

function services(workspace: string): AgentServices {
 return {
  workspace: () => workspace,
  inspectDataset: async () => ({}),
  inspectEnvironment: async () => ({}),
  submitJob: async () => { throw new Error('unused'); },
  getJob: () => { throw new Error('unused'); },
  getJobLogs: async () => '',
  cancelJob: async () => { throw new Error('unused'); },
  listArtifacts: () => [],
  inspectArtifact: async () => ({}),
  validateResult: async () => ({}),
  searchPapers: async () => [],
  readPaper: async () => ({}),
  emit: () => {},
 };
}

test('runtime readiness explains missing model configuration without opening a model session', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-status-'));
 try {
  const runtime = createAgentRuntime({ dataDir: dir, services: services(dir), model: null });
  assert.deepEqual(await runtime.status(), {
   ready: false,
   message: 'Configure a Pi AI provider and model before starting an agent turn.',
   hostExecutionEnabled: false,
  });
 } finally {
  await rm(dir, { recursive: true });
 }
});

test('runtime persists a session and runs it through Pi Durable with a configured provider', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-run-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([fauxAssistantMessage('A durable answer.')]);
 const events: string[] = [];
 try {
  const runtime = createAgentRuntime({
   dataDir: dir,
   services: services(dir),
   models,
   model: { provider: faux.provider.id, modelId: faux.models[0].id },
  });
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const result = await runtime.runAgent({
   projectId: 'project-a',
   sessionId: 'session-a',
   conversationId,
   prompt: 'Summarize the result.',
   onEvent: (event) => events.push(event.type),
  });
  assert.equal(result.answer, 'A durable answer.');
  assert.ok(events.includes('agent.update'));
  assert.ok(events.includes('chat.message'));
  await runtime.close();
 } finally {
  await rm(dir, { recursive: true });
 }
});

test('concurrent session opens share one Pi Durable harness', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-concurrent-open-'));
 const runtime = createAgentRuntime({ dataDir: dir, services: services(dir), model: null });
 try {
  const [firstId, secondId] = await Promise.all([
   runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' }),
   runtime.openSession({ projectId: 'project-a', sessionId: 'session-b' }),
  ]);
  assert.notEqual(firstId, secondId);
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('a parked job wait is signaled by Pi Durable after the runtime reopens', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-job-recovery-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('wait_job', { jobId: 'job-1' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The recovered job completed.'),
 ]);
 let status: 'running' | 'succeeded' = 'running';
 let notifyStarted: () => void = () => {};
 const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
 let getJobCalls = 0;
 const emitted: Array<{ type: string; data: unknown }> = [];
 const service = services(dir);
 service.emit = (_projectId, _sessionId, type, data) => emitted.push({ type, data });
 service.getJob = (id) => {
  getJobCalls++;
  notifyStarted();
  return {
   id, projectId: 'project-a', sessionId: 'session-a', status, spec: { projectId: 'project-a', sessionId: 'session-a', command: 'true', args: [], cpus: 1, idempotencyKey: id },
   createdAt: new Date(0).toISOString(), logPath: '', receiptPath: '',
  };
 };
 const runtimeOptions = {
  dataDir: dir,
  services: service,
  models,
  model: { provider: faux.provider.id, modelId: faux.models[0].id },
 };
 let first: ReturnType<typeof createAgentRuntime> | undefined;
 let recovered: ReturnType<typeof createAgentRuntime> | undefined;
 try {
  first = createAgentRuntime(runtimeOptions);
  const conversationId = await first.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const abandonedRun = first.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, requestId: 'recover-me', prompt: 'Wait for job-1.' }).catch((error: unknown) => error);
  await started;
  await new Promise((resolve) => setTimeout(resolve, 25));
  await first.close();
  await abandonedRun;

  recovered = createAgentRuntime({ ...runtimeOptions, sessions: [{ projectId: 'project-a', sessionId: 'session-a', conversationId }] });
  await recovered.start();
  status = 'succeeded';
  assert.equal(await recovered.signalJobComplete('job-1'), 1);
  const deadline = Date.now() + 2_000;
  let recoveredMessage = emitted.find(({ type, data }) => type === 'chat.message' && typeof data === 'object' && data !== null && 'content' in data && data.content === 'The recovered job completed.');
  while (!recoveredMessage && Date.now() < deadline) {
   await new Promise((resolve) => setTimeout(resolve, 10));
   recoveredMessage = emitted.find(({ type, data }) => type === 'chat.message' && typeof data === 'object' && data !== null && 'content' in data && data.content === 'The recovered job completed.');
  }
  assert.ok(recoveredMessage, 'reopened runtime emits the recovered answer without rerunning the request');
  assert.ok(emitted.some(({ type, data }) => type === 'chat.message' && typeof data === 'object' && data !== null && 'nativeEntryId' in data));
  assert.ok(getJobCalls >= 2);
 } finally {
  if (first) await first.close();
  if (recovered) await recovered.close();
  await rm(dir, { recursive: true });
 }
});

test('Pi child conversations run a profile and native reset starts a fresh context', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-child-reset-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('subagent', { profile: 'literature', task: 'Find methods papers about PCA population structure.' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The papers compare PCA eigenvalue scaling and ancestry structure.'),
  fauxAssistantMessage('I used the literature findings to compare PCA methods.'),
 ]);
 const emitted: string[] = [];
 const agentServices = services(dir);
 agentServices.emit = (_projectId, _sessionId, type, data) => emitted.push(`${type}:${JSON.stringify(data)}`);
 const runtime = createAgentRuntime({ dataDir: dir, services: agentServices, models, model: { provider: faux.provider.id, modelId: faux.models[0].id } });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const first = await runtime.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, prompt: 'Compare PCA methods using a literature child.' });
  assert.equal(first.answer, 'I used the literature findings to compare PCA methods.');
  assert.match(emitted.join('\n'), /"profile":"literature"/);

  await runtime.contextControl({ conversationId, action: 'reset' });
  faux.setResponses([fauxAssistantMessage('This answer starts after the native Pi reset.')]);
  const second = await runtime.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, prompt: 'Start a new analysis.' });
  assert.equal(second.answer, 'This answer starts after the native Pi reset.');
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});
