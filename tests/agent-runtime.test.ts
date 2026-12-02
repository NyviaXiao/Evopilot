import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { AgentServices, ApprovalRequest, ExecutionSpec } from '../contracts/index.ts';
import { createAgentRuntime } from '../agent/runtime.ts';
import { Registry } from '../scientific/registry.ts';
import { createExecutionEnv } from '../execution/environment.ts';
import { saveMemory } from '../agent/memory.ts';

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

test('research state persists in a native conversation document and appears in the budgeted context view', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-native-state-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 let runtime = createAgentRuntime({ dataDir: dir, services: services(dir), models, model: { provider: faux.provider.id, modelId: faux.models[0].id } });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const state = { objective: 'estimate ancestry', scientific_constraints: { reference_build: 'GRCh37' } };
  await runtime.updateResearchState(conversationId, state);
  assert.deepEqual(await runtime.getResearchState(conversationId), state);
  const projection = await runtime.getContext(conversationId);
  assert.ok(projection.modelWindowTokens > 0);
  assert.deepEqual(projection.selected.find(({ id }) => id === 'research-state:objective')?.content, { objective: 'estimate ancestry' });
  const page = await runtime.history(conversationId, { limit: 10 });
  assert.deepEqual(page.items, []);
  await runtime.close();
  runtime = createAgentRuntime({ dataDir: dir, services: services(dir), models, model: { provider: faux.provider.id, modelId: faux.models[0].id }, sessions: [{ projectId: 'project-a', sessionId: 'session-a', conversationId }] });
  await runtime.start();
  assert.deepEqual(await runtime.getResearchState(conversationId), state);
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('native Code Mode executes a nested deferred research tool in its sandbox', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-codemode-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('codemode', { code: 'return await tools.search_papers({ query: "PCA methods" });' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The literature search returned no matching records.'),
 ]);
 const agentServices = services(dir);
 const queries: string[] = [];
 agentServices.searchPapers = async (_projectId, query) => { queries.push(query); return []; };
 const runtime = createAgentRuntime({ dataDir: dir, services: agentServices, models, model: { provider: faux.provider.id, modelId: faux.models[0].id } });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const result = await runtime.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, prompt: 'Search the literature for PCA methods.' });
  assert.equal(result.answer, 'The literature search returned no matching records.');
  assert.deepEqual(queries, ['PCA methods']);
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('agent memory search uses the configured hybrid store without literal query overlap', async () => {
 const dir=await mkdtemp(join(tmpdir(),'evopilot-memory-tool-hybrid-'));
 await saveMemory(dir,'orchard experiment reference decision');
 const faux=fauxProvider();const models=createModels();models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('codemode',{code:'return await tools.search_memory({query:"semantic-only"});'}),{stopReason:'toolUse'}),
  fauxAssistantMessage('Lookup completed.'),
 ]);
 const runtime=createAgentRuntime({dataDir:dir,services:services(dir),models,model:{provider:faux.provider.id,modelId:faux.models[0].id},memoryOptions:{embed:{id:'test-embedding',embed:async()=>[1,0]}}});
 try {
  const conversationId=await runtime.openSession({projectId:'project-a',sessionId:'session-a'});
  await runtime.runAgent({projectId:'project-a',sessionId:'session-a',conversationId,prompt:'Perform the memory lookup.'});
  const transcript=JSON.stringify((await runtime.history(conversationId,{limit:20})).items.flatMap(entry=>entry.model??[]).filter(message=>message.role==='toolResult'));
  assert.ok(transcript.includes('orchard experiment reference decision'),'tool output must contain the semantic memory hit');
  assert.ok(transcript.includes('hybrid'),'tool output must report the configured retrieval mode');
 } finally {await runtime.close();await rm(dir,{recursive:true});}
});

test('trusted Python REPL retains variables, captures native child output, saves cells, and supports reset/close', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-python-repl-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('tool_search', { query: 'Python REPL stateful code' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('python_repl', { action: 'execute', code: 'value = 40\nprint("first cell")' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('python_repl', { action: 'execute', code: 'import os, subprocess, sys\nprint(value + 2)\nos.write(1, b"fd-out\\n")\nos.write(2, b"fd-err\\n")\nsubprocess.run([sys.executable, "-c", "print(\'child-out\')"], check=True)' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('python_repl', { action: 'reset' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('python_repl', { action: 'execute', code: 'print("value" in globals())' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('python_repl', { action: 'close' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The REPL state was reused and then reset.'),
 ]);
 const runtime = createAgentRuntime({
  dataDir: dir,
  services: services(dir),
  models,
  model: { provider: faux.provider.id, modelId: faux.models[0].id },
  allowHostExecution: true,
  pythonReplMode: 'trusted-dedicated',
  executionEnv: (cwd) => createExecutionEnv({ cwd, mode: 'trusted-dedicated', sharedReadOnlyRoots: [] }),
 });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const result = await runtime.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, prompt: 'Use the Python REPL to verify a calculation.' });
  assert.equal(result.answer, 'The REPL state was reused and then reset.');
  const transcript = JSON.stringify((await runtime.history(conversationId, { limit: 20 })).items);
  assert.match(transcript, /first cell/);
  assert.match(transcript, /42/);
  assert.match(transcript, /fd-out/);
  assert.match(transcript, /fd-err/);
  assert.match(transcript, /child-out/);
  assert.match(transcript, /False/);
  const scriptDirectory = join(dir, '.evopilot', 'python-repl', conversationId);
  const scripts = await readdir(scriptDirectory);
  assert.equal(scripts.length, 3);
  assert.match(await readFile(join(scriptDirectory, scripts[0]!), 'utf8'), /value = 40/);
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('large model-facing tool outputs remain fully readable through a resource reference', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-tool-output-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('tool_search', { query: 'search research papers' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('search_papers', { query: 'population structure' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The complete literature results are available by reference.'),
 ]);
 const fullOutput = 'research-result-'.repeat(2_000);
 const agentServices = services(dir);
 agentServices.searchPapers = async () => fullOutput;
 const runtime = createAgentRuntime({ dataDir: dir, services: agentServices, models, model: { provider: faux.provider.id, modelId: faux.models[0].id } });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  const result = await runtime.runAgent({ projectId: 'project-a', sessionId: 'session-a', conversationId, prompt: 'Search literature on population structure.' });
  assert.equal(result.answer, 'The complete literature results are available by reference.');
  const transcript = JSON.stringify((await runtime.history(conversationId, { limit: 20 })).items);
  const reference = transcript.match(/tool-result:\/\/(\d+)\/([a-f0-9]{64})/);
  assert.ok(reference, 'the model-facing tool result includes a persistent resource reference');
  const page = await runtime.readResource('project-a', `tool-result://${reference[1]}/${reference[2]}`);
  assert.equal(page.eof, true);
  assert.ok(page.content.includes(fullOutput), 'the offloaded resource retains the complete tool output');
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('native approval parks a deferred job call, reloads its memo, and submits the exact approved operation', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-approval-'));
 const registry = new Registry(join(dir, 'registry'));
 const project = registry.createProject('Native approval');
 const session = registry.createSession(project.id, 'Approval session');
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('tool_search', { query: 'submit scientific job' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage(fauxToolCall('submit_job', { command: 'python', args: ['analysis.py'], cpus: 2, idempotencyKey: 'approval-job-1' }), { stopReason: 'toolUse' }),
  fauxAssistantMessage('The approved job was submitted.'),
 ]);
 let resolveApproval!: (approval: ApprovalRequest) => void;
 const approvalCreated = new Promise<ApprovalRequest>((resolve) => { resolveApproval = resolve; });
 let createCalls = 0;
 let getCalls = 0;
 let submitted: ExecutionSpec | undefined;
 const agentServices = services(project.workspace);
 agentServices.submitJob = async (spec) => {
  assert.ok(spec.approvalId);
  registry.consumeApprovalRequest(spec.approvalId, spec);
  submitted = spec;
  return { id: 'job-native-approved', projectId: project.id, sessionId: session.id, status: 'pending', spec, createdAt: new Date(0).toISOString(), logPath: '', receiptPath: '' };
 };
 let runtime: ReturnType<typeof createAgentRuntime> | undefined;
 let run: Promise<{ result: { requestId: string; answer: string } } | { error: unknown }> | undefined;
 try {
  runtime = createAgentRuntime({
   dataDir: join(dir, 'runtime'),
   services: agentServices,
   models,
   model: { provider: faux.provider.id, modelId: faux.models[0].id },
   approvals: {
    createApprovalRequest(input) {
     createCalls++;
     const approval = registry.createApprovalRequest(input);
     resolveApproval(approval);
     return Promise.resolve(approval);
    },
    getApprovalRequest(id) {
     getCalls++;
     return registry.getApprovalRequest(id);
    },
   },
  });
  const conversationId = await runtime.openSession({ projectId: project.id, sessionId: session.id });
  run = runtime.runAgent({ projectId: project.id, sessionId: session.id, conversationId, prompt: 'Submit the approved analysis job.' }).then(
   (result) => ({ result }),
   (error: unknown) => ({ error }),
  );

  let approvalTimer: ReturnType<typeof setTimeout>;
  const request = await Promise.race([
   approvalCreated,
   new Promise<never>((_resolve, reject) => { approvalTimer = setTimeout(() => reject(new Error('Timed out waiting for the native tool approval request.')), 3_000); }),
  ]).finally(() => clearTimeout(approvalTimer!));
  assert.equal(request.status, 'pending');
  assert.equal(request.operation.nativeContext?.conversationId, conversationId);
  assert.ok(request.operation.nativeContext?.toolTaskId);
  registry.resolveApprovalRequest(request.id, 'approved', 'Approved in the test');

  const deadline = Date.now() + 3_000;
  let delivered = 0;
  while (delivered === 0 && Date.now() < deadline) {
   delivered = await runtime.signalApprovalResolved(request.id);
   if (delivered === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(delivered > 0, 'approval signal wakes the parked Pi tool task');

  let runTimer: ReturnType<typeof setTimeout>;
  const outcome = await Promise.race([
   run,
   new Promise<{ timedOut: true }>((resolve) => { runTimer = setTimeout(() => resolve({ timedOut: true }), 3_000); }),
  ]).finally(() => clearTimeout(runTimer!));
  assert.ok(!('timedOut' in outcome), 'the resumed request reaches a final answer');
  if ('error' in outcome) throw outcome.error;
  assert.equal(outcome.result.answer, 'The approved job was submitted.');
  assert.equal(createCalls, 1, 'the parked tool task reuses its persisted approval request');
  assert.ok(getCalls > 0, 'the resumed tool task reads its persisted approval ID');
  assert.equal(submitted?.approvalId, request.id);
  assert.deepEqual(submitted?.nativeContext, request.operation.nativeContext);
  assert.equal(submitted?.idempotencyKey, request.operation.idempotencyKey);
 } finally {
  if (runtime) await runtime.close();
  registry.close();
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
  fauxAssistantMessage('{"findings":["The papers compare PCA eigenvalue scaling and ancestry structure."],"evidence_refs":[],"recommendations":[],"uncertainties":[]}'),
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

test('completed background children release their native concurrency slot', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-agent-background-children-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage('{"findings":["First background search completed."],"evidence_refs":[],"recommendations":[],"uncertainties":[]}'),
  fauxAssistantMessage('{"findings":["Second background search completed."],"evidence_refs":[],"recommendations":[],"uncertainties":[]}'),
 ]);
 const runtime = createAgentRuntime({
  dataDir: dir,
  services: services(dir),
  models,
  model: { provider: faux.provider.id, modelId: faux.models[0].id },
  maxConcurrentSubagents: 1,
 });
 try {
  const conversationId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-a' });
  await runtime.delegateSubagent({ conversationId, profile: 'literature', task: 'Find methods papers.', mode: 'background', requestId: 'background-1' });
  const deadline = Date.now() + 3_000;
  let children = await runtime.listSubagents(conversationId);
  while (children[0]?.status !== 'succeeded' && Date.now() < deadline) {
   await new Promise((resolve) => setTimeout(resolve, 10));
   children = await runtime.listSubagents(conversationId);
  }
  assert.equal(children[0]?.status, 'succeeded');
  assert.deepEqual(children[0]?.result?.findings, ['First background search completed.']);

  await runtime.delegateSubagent({ conversationId, profile: 'literature', task: 'Find another methods paper.', mode: 'background', requestId: 'background-2' });
  const secondDeadline = Date.now() + 3_000;
  children = await runtime.listSubagents(conversationId);
  while (children.length < 2 || children[1]?.status !== 'succeeded') {
   if (Date.now() >= secondDeadline) break;
   await new Promise((resolve) => setTimeout(resolve, 10));
   children = await runtime.listSubagents(conversationId);
  }
  assert.equal(children[1]?.status, 'succeeded');
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true });
 }
});

test('a child answer that violates its profile result contract is reported as failed', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-child-result-'));
 const faux = fauxProvider();
 const models = createModels();models.setProvider(faux.provider);
 faux.setResponses([fauxAssistantMessage('I finished but omitted the required JSON result.')]);
 const runtime = createAgentRuntime({dataDir:dir,services:services(dir),models,model:{provider:faux.provider.id,modelId:faux.models[0].id}});
 try {
  const conversationId=await runtime.openSession({projectId:'project-a',sessionId:'session-a'});
  const result=await runtime.delegateSubagent({conversationId,profile:'literature',task:'Compare methods with evidence.',mode:'foreground'});
  assert.equal(result.status,'failed');
  assert.match(result.error!,/JSON/);
 } finally {await runtime.close();await rm(dir,{recursive:true});}
});
