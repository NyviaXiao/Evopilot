import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { Harness, UserEntry, createRegistry, defineExtension, defineSignal, defineTool, type ConversationId, type Conversation, type TaskId } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { bool, obj } from '@earendil-works/pi-schema';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSubagentService } from '../agent/extensions/subagent.ts';
import { createAgentRuntime } from '../agent/runtime.ts';
import type { AgentServices, Artifact } from '../contracts/index.ts';
import { ResourceAccessError } from '../agent/resource-reader.ts';
import { MAIN_CONTEXT_POLICY } from '../agent/harness-policy.ts';
import { readSessionBinding, writeSessionBinding } from '../agent/session-binding.ts';
import { DEFAULT_SUBAGENT_PROFILES, SubagentsDoc } from '../agent/subagents.ts';

const validLiterature = JSON.stringify({ findings: ['reviewed the method'], evidence_refs: ['evidence://e1'], recommendations: ['compare assumptions'], uncertainties: [] });
const reviewerResult = JSON.stringify({ findings: ['independent review'], evidence_refs: [], methodological_issues: [], recommendations: [], uncertainties: [] });

function appendUser(harness: Harness, conversationId: ConversationId, content: string) {
 return harness.commit(tx => tx.appendEntry(UserEntry, conversationId, { model: [{ role: 'user', content, timestamp: Date.now() }] }), BACKGROUND_CONTEXT);
}

test('native child policies, fork history, typed references, session bindings, and recovery survive reopen', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-core-subagent-'));
 const childFaux = fauxProvider();
 const childModels = createModels();
 childModels.setProvider(childFaux.provider);
 const registry = createRegistry();
 const watched: Array<{ conversationId: string; projectId: string; sessionId: string }> = [];
 const transcripts: Array<{ conversationId: string; messages: string }> = [];
 let harness: Harness | undefined;
 let service: ReturnType<typeof createSubagentService> | undefined;
 const profileOutput = (messages: string) => messages.includes('blind reviewer task') ? reviewerResult : validLiterature;

 const makeService = async (current: Harness) => {
  const next = createSubagentService({
   getHarness: async () => current,
   context: BACKGROUND_CONTEXT,
   profiles: DEFAULT_SUBAGENT_PROFILES,
   maxConcurrent: 4,
   workspace: () => dir,
   getBinding: (conversationId, context) => readSessionBinding(current, conversationId, context),
   getResearchState: async conversationId => (await current.snapshot((await import('../agent/context.ts')).ResearchStateDoc, conversationId, BACKGROUND_CONTEXT))?.state ?? {},
   makeChildAgent: (_profile, binding) => ({ model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [], instructions: `Task: ${binding.task}` }),
   watchConversation: async (conversation: Conversation, projectId, sessionId) => { watched.push({ conversationId: String(conversation.id), projectId, sessionId }); },
   validateResourceRef: async (projectId, ref, _context, policy) => {
    if (projectId !== 'project-a' || ref !== 'evidence://e1' || (policy.resourceAccess === 'explicit' && !policy.resourceRefs.includes(ref))) throw new ResourceAccessError(`Unavailable test reference ${ref}`, 403);
   },
  });
  return next;
 };

 try {
  childFaux.setResponses(Array.from({ length: 7 }, () => (context) => {
   const messages = JSON.stringify(context.messages);
   const userTask = context.messages.filter(message => message.role === 'user').map(message => JSON.stringify(message.content)).join('\n');
   const conversationId = String(context.messages.length);
   transcripts.push({ conversationId, messages: `${messages}\n${userTask}` });
   if (userTask.includes('wrong result field type')) return fauxAssistantMessage(JSON.stringify({ findings: 'should be an array', evidence_refs: [], recommendations: [], uncertainties: [] }));
   if (userTask.includes('missing resource')) return fauxAssistantMessage(JSON.stringify({ findings: ['bad reference'], evidence_refs: ['evidence://missing'], recommendations: [], uncertainties: [] }));
   return fauxAssistantMessage(profileOutput(messages));
  }));
  const storage = await openNodeSqliteStorage(join(dir, 'agent.sqlite'));
  harness = await Harness.open(storage, { models: childModels, registry }, BACKGROUND_CONTEXT);
  service = await makeService(harness);
  registry.install(service.extension);

  const rootA = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  const rootB = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, rootA.id, { projectId: 'project-a', sessionId: 'session-a', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, rootB.id, { projectId: 'project-a', sessionId: 'session-b', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  await appendUser(harness, rootA.id, 'PRIVATE_PARENT_A_HISTORY');
  await appendUser(harness, rootB.id, 'PRIVATE_PARENT_B_HISTORY');

  const fresh = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'fresh task', mode: 'foreground', contextMode: 'fresh', requestId: 'same-request-id', contextRefs: ['evidence://e1'] });
  const selective = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'selective task', mode: 'foreground', contextMode: 'selective', requestId: 'selective-a' });
  const fork = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'fork task', mode: 'foreground', contextMode: 'fork', requestId: 'fork-a' });
  const secondSession = await service.launch({ conversationId: String(rootB.id), profile: 'literature', task: 'second session task', mode: 'foreground', contextMode: 'fresh', requestId: 'same-request-id', contextRefs: ['evidence://e1'] });
  const reviewer = await service.launch({ conversationId: String(rootB.id), profile: 'reviewer', task: 'blind reviewer task', mode: 'foreground', contextMode: 'fresh', requestId: 'reviewer-b' });
  const badType = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'wrong result field type', mode: 'foreground', contextMode: 'fresh', requestId: 'bad-type-a' });
  const badReference = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'missing resource', mode: 'foreground', contextMode: 'fresh', requestId: 'bad-reference-a' });

  assert.equal(fresh.status, 'succeeded');
  assert.equal(selective.status, 'succeeded');
  assert.equal(fork.status, 'succeeded');
  assert.equal(secondSession.status, 'succeeded');
  assert.equal(reviewer.status, 'succeeded');
  assert.equal(badType.status, 'failed');
  assert.match(badType.error!, /findings.*string\[\]/);
  assert.equal(badReference.status, 'failed');
  assert.match(badReference.error!, /reference is unavailable/);

  const freshBinding = await readSessionBinding(harness, Number(fresh.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  const selectiveBinding = await readSessionBinding(harness, Number(selective.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  const forkBinding = await readSessionBinding(harness, Number(fork.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  const reviewerBinding = await readSessionBinding(harness, Number(reviewer.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  assert.equal(freshBinding.policy.history, 'fresh');
  assert.equal(freshBinding.policy.memory, 'none');
  assert.deepEqual(freshBinding.policy.resourceRefs, ['evidence://e1']);
  assert.equal(freshBinding.policy.resourceAccess, 'explicit');
  assert.equal(selectiveBinding.policy.history, 'selective');
  assert.equal(selectiveBinding.policy.memory, 'relevant');
  assert.equal(selectiveBinding.policy.resourceAccess, 'project');
  assert.equal(forkBinding.policy.history, 'fork');
  assert.equal(reviewerBinding.policy.readOnly, true);
  assert.deepEqual(reviewerBinding.policy.capabilities.includes('execution'), false);

  const rootAChildren = await service.list(String(rootA.id));
  assert.equal(rootAChildren.length, 5);
  const beforeDuplicate = rootAChildren.map(child => child.conversationId);
  const duplicate = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'fresh task', mode: 'foreground', contextMode: 'fresh', requestId: 'same-request-id', contextRefs: ['evidence://e1'] });
  assert.equal(duplicate.conversationId, fresh.conversationId);
  const duplicateFork = await service.launch({ conversationId: String(rootA.id), profile: 'literature', task: 'fork task', mode: 'foreground', contextMode: 'fork', requestId: 'fork-a' });
  assert.equal(duplicateFork.conversationId, fork.conversationId);
  assert.deepEqual((await service.list(String(rootA.id))).map(child => child.conversationId), beforeDuplicate);
  const freshAgent = await (await harness.conversation(Number(fresh.conversationId) as ConversationId, BACKGROUND_CONTEXT))!.agent(BACKGROUND_CONTEXT);
  const secondSessionAgent = await (await harness.conversation(Number(secondSession.conversationId) as ConversationId, BACKGROUND_CONTEXT))!.agent(BACKGROUND_CONTEXT);
  assert.notEqual(freshAgent.cwd, secondSessionAgent.cwd, 'identical request IDs from separate sessions must not share a child workspace');

  const forkConversation = await harness.conversation(Number(fork.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  assert.ok(forkConversation);
  const forkMessages = JSON.stringify((await forkConversation.context(BACKGROUND_CONTEXT)).messages);
  assert.match(forkMessages, /PRIVATE_PARENT_A_HISTORY/);
  const freshConversation = await harness.conversation(Number(fresh.conversationId) as ConversationId, BACKGROUND_CONTEXT);
  assert.ok(freshConversation);
  assert.doesNotMatch(JSON.stringify((await freshConversation.context(BACKGROUND_CONTEXT)).messages), /PRIVATE_PARENT_A_HISTORY/);

  const childFromA = new Set([fresh.conversationId, selective.conversationId, fork.conversationId, badType.conversationId, badReference.conversationId]);
  assert.ok(watched.some(item => childFromA.has(item.conversationId) && item.projectId === 'project-a' && item.sessionId === 'session-a'));
  assert.ok(watched.some(item => item.conversationId === secondSession.conversationId && item.projectId === 'project-a' && item.sessionId === 'session-b'));
  assert.ok(watched.some(item => item.conversationId === reviewer.conversationId && item.sessionId === 'session-b'));

  await harness.commit(async tx=>{
   const historical=(await tx.doc(SubagentsDoc,rootA.id)).children.find(child=>child.conversationId===fresh.conversationId)!;
   historical.result={findings:'Accepted by the earlier profile schema.',evidence_refs:[],recommendations:[],uncertainties:[]};
   delete historical.resultValidated;
  },BACKGROUND_CONTEXT);

  await harness.close(BACKGROUND_CONTEXT);
  harness = await Harness.open(await openNodeSqliteStorage(join(dir, 'agent.sqlite')), { models: childModels, registry }, BACKGROUND_CONTEXT);
  service = await makeService(harness);
  registry.install(service.extension);
  await service.restore(String(rootA.id));
  await service.restore(String(rootB.id));
  assert.equal((await service.list(String(rootA.id))).length, 5);
  assert.equal((await service.list(String(rootB.id))).length, 2);
  const historical=await service.get(String(rootA.id),fresh.conversationId);
  assert.equal(historical.status,'succeeded');
  assert.equal(historical.result?.findings,'Accepted by the earlier profile schema.');
  assert.equal(historical.resultValidated,undefined,'historical acceptance is preserved without claiming new validation');
  assert.equal((await readSessionBinding(harness, Number(secondSession.conversationId) as ConversationId, BACKGROUND_CONTEXT)).sessionId, 'session-b');
 } finally {
  if (harness) await harness.close(BACKGROUND_CONTEXT);
  await rm(dir, { recursive: true, force: true });
 }
});

test('model-side launch and wait park on native Pi tasks and collect a child result', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-subagent-tool-wait-'));
 const parentFaux = fauxProvider({ provider: 'subagent-parent', models: [{ id: 'parent-model' }] });
 const childFaux = fauxProvider({ provider: 'subagent-child', models: [{ id: 'child-model' }] });
 const models = createModels();
 models.setProvider(parentFaux.provider);
 models.setProvider(childFaux.provider);
 const registry = createRegistry();
 let harness: Harness | undefined;
 let service: ReturnType<typeof createSubagentService> | undefined;
 let releaseChild!: () => void;
 let childStarted!: () => void;
 const childStartedPromise = new Promise<void>(resolve => { childStarted = resolve; });
 const childGate = new Promise<void>(resolve => { releaseChild = resolve; });
 try {
  const storage = await openNodeSqliteStorage(join(dir, 'agent.sqlite'));
  harness = await Harness.open(storage, { models, registry }, BACKGROUND_CONTEXT);
  service = createSubagentService({
   getHarness: async () => harness!, context: BACKGROUND_CONTEXT, profiles: DEFAULT_SUBAGENT_PROFILES, maxConcurrent: 2, workspace: () => dir,
   getBinding: (conversationId, context) => readSessionBinding(harness!, conversationId, context),
   getResearchState: async () => ({}),
   makeChildAgent: (_profile, binding) => ({ model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [], instructions: `Task: ${binding.task}` }),
   watchConversation: async () => {},
   validateResourceRef: async (projectId, ref) => { if (projectId !== 'project-a' || ref !== 'evidence://e1') throw new ResourceAccessError('Missing test resource', 403); },
  });
  registry.install(service.extension);
  const parent = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: parentFaux.provider.id, modelId: parentFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, parent.id, { projectId: 'project-a', sessionId: 'session-tools', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  childFaux.setResponses([async () => {
   childStarted();
   await childGate;
   return fauxAssistantMessage(validLiterature);
  }]);
  parentFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('subagent', { profile: 'literature', task: 'background task', mode: 'background', contextMode: 'fresh' }), { stopReason: 'toolUse' }),
   async () => {
    const [record] = await service!.list(String(parent.id));
    assert.ok(record);
    return fauxAssistantMessage(fauxToolCall('subagent_wait', { childConversationIds: [record.conversationId] }), { stopReason: 'toolUse' });
   },
   fauxAssistantMessage(fauxToolCall('subagent_list', {}), { stopReason: 'toolUse' }),
   async () => {
    const [record] = await service!.list(String(parent.id));
    assert.ok(record);
    return fauxAssistantMessage(fauxToolCall('subagent_get', { childConversationId: record.conversationId }), { stopReason: 'toolUse' });
   },
   async () => {
    const [record] = await service!.list(String(parent.id));
    assert.ok(record);
    return fauxAssistantMessage(fauxToolCall('subagent_collect', { childConversationId: record.conversationId }), { stopReason: 'toolUse' });
   },
   fauxAssistantMessage('The completed child result was collected.'),
  ]);

  const submission = await parent.submit({ type: 'input', content: 'delegate and wait' }, BACKGROUND_CONTEXT);
  const outcome = submission.wait(BACKGROUND_CONTEXT);
  await childStartedPromise;
  const deadline = Date.now() + 3_000;
  let parked = false;
  while (Date.now() < deadline) {
   const inspection = await harness.inspect(BACKGROUND_CONTEXT);
   parked = inspection.tasks.some(item => item.record.kind === 'evopilot.subagent-native-wait' && item.state.kind === 'waiting');
   if (parked) break;
   await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(parked, true, 'the model wait action creates a persisted native Pi task wait');
  releaseChild();
  const settled = await outcome;
  assert.equal(settled.status, 'done');
  const children = await service.list(String(parent.id));
  assert.equal(children.length, 1);
  assert.equal(children[0]?.status, 'succeeded');
  assert.deepEqual(children[0]?.result?.findings, ['reviewed the method']);
  assert.ok(parentFaux.state.callCount >= 6);
  assert.equal(childFaux.state.callCount, 1);
 } finally {
  releaseChild?.();
  if (harness) await harness.close(BACKGROUND_CONTEXT);
  await rm(dir, { recursive: true, force: true });
 }
});

test('real runtime keeps a Fresh Reviewer read-only, omits unrelated context, and enforces native maxTurns', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-subagent-runtime-policy-'));
 const faux = fauxProvider();
 const models = createModels();
 models.setProvider(faux.provider);
 const model = { provider: faux.provider.id, modelId: faux.models[0].id };
 const unrelatedArtifact: Artifact = { id: 'artifact-secret', projectId: 'project-a', path: 'results/unrelated.txt', name: 'UNRELATED_ARTIFACT_SECRET', sha256: 'a'.repeat(64), validation: 'passed', provenance: {} };
 const services: AgentServices = {
  workspace: () => dir,
  inspectDataset: async () => ({}),
  inspectEnvironment: async () => ({}),
  submitJob: async () => { throw new Error('unused'); },
  getJob: () => { throw new Error('unused'); },
  getJobLogs: async () => '',
  cancelJob: async () => { throw new Error('unused'); },
  listArtifacts: () => [unrelatedArtifact],
  inspectArtifact: async () => unrelatedArtifact,
  validateResult: async () => ({}),
  searchPapers: async () => [],
  readPaper: async () => ({}),
  emit: () => {},
 };
 const reviewerProfile = {
  name: 'reviewer', description: 'Independent read-only review.', instructions: 'Independently review the task.',
  capabilities: ['skills', 'scientific', 'literature'] as const, contextMode: 'fresh' as const, readOnly: true, maxTurns: 4,
  outputFields: ['findings', 'evidence_refs', 'methodological_issues', 'recommendations', 'uncertainties'] as const,
  outputFieldTypes: { findings: 'string[]', evidence_refs: 'string[]', methodological_issues: 'string[]', recommendations: 'string[]', uncertainties: 'string[]' } as const,
 };
 const boundedProfile = {
  name: 'bounded', description: 'One tool round only.', instructions: 'Use at most one tool round.',
  capabilities: ['literature'] as const, contextMode: 'fresh' as const, readOnly: true, maxTurns: 1,
  outputFields: ['findings', 'evidence_refs', 'recommendations', 'uncertainties'] as const,
  outputFieldTypes: { findings: 'string[]', evidence_refs: 'string[]', recommendations: 'string[]', uncertainties: 'string[]' } as const,
 };
 const requests: string[] = [];
 const runtime = createAgentRuntime({ dataDir: join(dir, 'runtime'), services, models, model, subagentProfiles: [reviewerProfile, boundedProfile] });
 try {
  const rootId = await runtime.openSession({ projectId: 'project-a', sessionId: 'session-review' });
  await runtime.updateResearchState(rootId, { objective: 'PARENT_STATE_SECRET', research_decisions: ['PARENT_DECISION_SECRET'] });
  await runtime.saveMemory('project-a', 'MEMORY_SECRET that a blind review must not see.');
  faux.setResponses([
   (context) => { requests.push(JSON.stringify(context.messages)); return fauxAssistantMessage(fauxToolCall('tool_search', { query: 'save_memory python_repl bash shell write' }), { stopReason: 'toolUse' }); },
   (context) => { requests.push(JSON.stringify(context.messages)); return fauxAssistantMessage(fauxToolCall('codemode', { code: 'return await tools.save_memory({ content: "UNAUTHORIZED_WRITE_MARKER" });' }), { stopReason: 'toolUse' }); },
   (context) => { requests.push(JSON.stringify(context.messages)); return fauxAssistantMessage(reviewerResult); },
   fauxAssistantMessage(fauxToolCall('tool_search', { query: 'search papers' }), { stopReason: 'toolUse' }),
  ]);
  const reviewed = await runtime.delegateSubagent({ conversationId: rootId, profile: 'reviewer', task: 'Review independently without parent conclusions.', mode: 'foreground', contextMode: 'fresh' });
  assert.equal(reviewed.status, 'succeeded');
  assert.deepEqual(reviewed.result?.findings, ['independent review']);
  const requestText = requests.join('\n');
  assert.doesNotMatch(requestText, /PARENT_STATE_SECRET|PARENT_DECISION_SECRET|MEMORY_SECRET|UNRELATED_ARTIFACT_SECRET/);
  assert.doesNotMatch(requests[0]!, /tools\.save_memory|## memory/);
  const toolResults = requests.flatMap(request => JSON.parse(request) as Array<{ role?: string; content?: unknown }>).filter(message => message.role === 'toolResult').map(message => JSON.stringify(message.content));
  const searchResults = toolResults.filter(result => result.includes('Loaded 1 tool'));
  assert.ok(searchResults.length > 0);
  assert.ok(searchResults.every(result => result.includes('inspect_environment')));
  assert.ok(searchResults.every(result => !/save_memory|python_repl|submit_job|bash/.test(result)));
  assert.ok(toolResults.some(result => result.includes('tools.save_memory does not exist')));
  assert.doesNotMatch(await runtime.readMemory('project-a'), /UNAUTHORIZED_WRITE_MARKER/);
  const childContext = await runtime.getContext(reviewed.conversationId);
  assert.ok(childContext.selected.every(source => !/artifact-secret|UNRELATED_ARTIFACT_SECRET|MEMORY_SECRET|PARENT_STATE_SECRET/.test(JSON.stringify(source))));

  const bounded = await runtime.delegateSubagent({ conversationId: rootId, profile: 'bounded', task: 'Use one tool round and stop.', mode: 'foreground', contextMode: 'fresh' });
  assert.equal(bounded.status, 'failed');
  assert.match(bounded.error ?? '', /turn_limit/);
  assert.ok(faux.state.callCount >= 4);
 } finally {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
 }
});

test('native model wait survives a Harness restart and resumes the same child submission', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-subagent-wait-restart-'));
 const parentFaux = fauxProvider({ provider: 'subagent-restart-parent', models: [{ id: 'parent-model' }] });
 const childFaux = fauxProvider({ provider: 'subagent-restart-child', models: [{ id: 'child-model' }] });
 const models = createModels();
 models.setProvider(parentFaux.provider);
 models.setProvider(childFaux.provider);
 const registry = createRegistry();
 const gateSignal = defineSignal({ name: 'test.subagent-release', version: 1, schema: obj({ released: bool() }) });
 let harness: Harness | undefined;
 let service: ReturnType<typeof createSubagentService> | undefined;
 let childIsSleeping!: () => void;
 const childSleeping = new Promise<void>(resolve => { childIsSleeping = resolve; });
 try {
  const childGateExtension = defineExtension({
   name: 'test-subagent-restart-gate',
   tools: [defineTool({
    name: 'wait_for_restart_release', description: 'Wait until the test releases this child.', parameters: obj({}), replay: 'safe',
    execute: async (_args, api) => {
     if (api.wake) return { output: [{ type: 'text' as const, text: 'released' }] };
     childIsSleeping();
     return { kind: 'sleep' as const, signals: [gateSignal.key('release')], checkpoint: { phase: 'waiting' } };
    },
   })],
  });
  const storagePath = join(dir, 'agent.sqlite');
  const storage = await openNodeSqliteStorage(storagePath);
  harness = await Harness.open(storage, { models, registry }, BACKGROUND_CONTEXT);
  service = createSubagentService({
   getHarness: async () => harness!, context: BACKGROUND_CONTEXT, profiles: DEFAULT_SUBAGENT_PROFILES, maxConcurrent: 2, workspace: () => dir,
   getBinding: (conversationId, context) => readSessionBinding(harness!, conversationId, context),
   getResearchState: async () => ({}),
   makeChildAgent: () => ({ model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [childGateExtension] }),
   watchConversation: async () => {},
   validateResourceRef: async (projectId, ref) => { if (projectId !== 'project-a' || ref !== 'evidence://e1') throw new ResourceAccessError('Missing test resource', 403); },
  });
  registry.install(service.extension);
  registry.install(childGateExtension);
  const parent = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: parentFaux.provider.id, modelId: parentFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, parent.id, { projectId: 'project-a', sessionId: 'session-restart', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  childFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('wait_for_restart_release', {}), { stopReason: 'toolUse' }),
   fauxAssistantMessage(validLiterature),
  ]);
  parentFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('subagent', { profile: 'literature', task: 'restart-safe task', mode: 'background', contextMode: 'fresh' }), { stopReason: 'toolUse' }),
   async () => {
    const [record] = await service!.list(String(parent.id));
    assert.ok(record);
    return fauxAssistantMessage(fauxToolCall('subagent_wait', { childConversationIds: [record.conversationId] }), { stopReason: 'toolUse' });
   },
   fauxAssistantMessage('The restarted child result was collected.'),
  ]);

  const submission = await parent.submit({ type: 'input', content: 'delegate and wait across restart' }, BACKGROUND_CONTEXT);
  const originalWait = submission.wait(BACKGROUND_CONTEXT).catch(() => undefined);
  await childSleeping;
  const deadline = Date.now() + 3_000;
  let childId = '';
  let childTaskId: TaskId | undefined;
  let parentParked = false;
  while (Date.now() < deadline) {
   const [record] = await service.list(String(parent.id));
   assert.ok(record);
   childId = record.conversationId;
   const inspection = await harness.inspect(BACKGROUND_CONTEXT);
   parentParked = inspection.tasks.some(item => item.record.kind === 'evopilot.subagent-native-wait' && item.state.kind === 'waiting');
   childTaskId = inspection.tasks.find(item => item.record.conversationId === Number(childId) && item.state.kind === 'sleeping')?.record.id as TaskId | undefined;
   if (parentParked && childTaskId) break;
   await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(parentParked, true);
  assert.ok(childTaskId, 'the child tool must be durably sleeping on its release signal');
  await harness.close(BACKGROUND_CONTEXT);
  await originalWait;
  harness = await Harness.open(await openNodeSqliteStorage(storagePath), { models, registry }, BACKGROUND_CONTEXT);
  registry.install(service.extension);
  registry.install(childGateExtension);
  await service.restore(String(parent.id));
  const recoveredChild = await harness.conversation(Number(childId) as ConversationId, BACKGROUND_CONTEXT);
  assert.ok(recoveredChild);
  assert.equal(await harness.signal(childTaskId, gateSignal, 'release', { released: true }, BACKGROUND_CONTEXT), 'delivered');
  const recoveredSubmission = await harness.submission(submission.id, BACKGROUND_CONTEXT);
  assert.ok(recoveredSubmission);
  const settled = await recoveredSubmission.wait(BACKGROUND_CONTEXT);
  assert.equal(settled.status, 'done');
  assert.equal(parentFaux.state.callCount, 3);
  assert.equal(childFaux.state.callCount, 2);
  const children = await service.list(String(parent.id));
  assert.equal(children.length, 1);
  assert.equal(children[0]?.conversationId, childId);
  assert.equal(children[0]?.status, 'succeeded');
  assert.deepEqual(children[0]?.result?.findings, ['reviewed the method']);
 } finally {
  if (harness) await harness.close(BACKGROUND_CONTEXT);
  await rm(dir, { recursive: true, force: true });
 }
});

test('model-side subagent_cancel aborts native child work and reports cancellation', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-subagent-cancel-'));
 const parentFaux = fauxProvider({ provider: 'subagent-cancel-parent', models: [{ id: 'parent-model' }] });
 const childFaux = fauxProvider({ provider: 'subagent-cancel-child', models: [{ id: 'child-model' }] });
 const models = createModels();
 models.setProvider(parentFaux.provider);
 models.setProvider(childFaux.provider);
 const registry = createRegistry();
 const gateSignal = defineSignal({ name: 'test.subagent-cancel-release', version: 1, schema: obj({ released: bool() }) });
 let harness: Harness | undefined;
 let service: ReturnType<typeof createSubagentService> | undefined;
 let childIsSleeping!: () => void;
 const childSleeping = new Promise<void>(resolve => { childIsSleeping = resolve; });
 try {
  const childGateExtension = defineExtension({
   name: 'test-subagent-cancel-gate',
   tools: [defineTool({
    name: 'wait_for_cancel', description: 'Wait until cancellation.', parameters: obj({}), replay: 'safe',
    execute: async (_args, api) => {
     if (api.wake) return { output: [{ type: 'text' as const, text: 'released' }] };
     childIsSleeping();
     return { kind: 'sleep' as const, signals: [gateSignal.key('release')], checkpoint: { phase: 'waiting' } };
    },
   })],
  });
  harness = await Harness.open(await openNodeSqliteStorage(join(dir, 'agent.sqlite')), { models, registry }, BACKGROUND_CONTEXT);
  service = createSubagentService({
   getHarness: async () => harness!, context: BACKGROUND_CONTEXT, profiles: DEFAULT_SUBAGENT_PROFILES, maxConcurrent: 2, workspace: () => dir,
   getBinding: (conversationId, context) => readSessionBinding(harness!, conversationId, context),
   getResearchState: async () => ({}),
   makeChildAgent: () => ({ model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [childGateExtension] }),
   watchConversation: async () => {},
   validateResourceRef: async (projectId, ref) => { if (projectId !== 'project-a' || ref !== 'evidence://e1') throw new ResourceAccessError('Missing test resource', 403); },
  });
  registry.install(service.extension);
  registry.install(childGateExtension);
  const parent = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: parentFaux.provider.id, modelId: parentFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, parent.id, { projectId: 'project-a', sessionId: 'session-cancel', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  childFaux.setResponses([fauxAssistantMessage(fauxToolCall('wait_for_cancel', {}), { stopReason: 'toolUse' })]);
  parentFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('subagent', { profile: 'literature', task: 'cancel me', mode: 'background', contextMode: 'fresh' }), { stopReason: 'toolUse' }),
   async () => {
    await childSleeping;
    const [record] = await service!.list(String(parent.id));
    assert.ok(record);
    return fauxAssistantMessage(fauxToolCall('subagent_cancel', { childConversationId: record.conversationId }), { stopReason: 'toolUse' });
   },
   fauxAssistantMessage('The native child was cancelled.'),
  ]);
  const submitted = await parent.submit({ type: 'input', content: 'start and cancel child' }, BACKGROUND_CONTEXT);
  assert.equal((await submitted.wait(BACKGROUND_CONTEXT)).status, 'done');
  const [record] = await service.list(String(parent.id));
  assert.ok(record);
  assert.equal(record.status, 'cancelled');
  assert.match(record.error ?? '', /aborted/);
  assert.equal(parentFaux.state.callCount, 3);
  assert.equal(childFaux.state.callCount, 1);
 } finally {
  if (harness) await harness.close(BACKGROUND_CONTEXT);
  await rm(dir, { recursive: true, force: true });
 }
});

test('restored legacy queued submissions wait on native Pi tasks and complete without duplicate children', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'evopilot-subagent-legacy-queue-'));
 const parentFaux = fauxProvider({ provider: 'subagent-legacy-parent', models: [{ id: 'parent-model' }] });
 const childFaux = fauxProvider({ provider: 'subagent-legacy-child', models: [{ id: 'child-model' }] });
 const models = createModels();
 models.setProvider(parentFaux.provider);
 models.setProvider(childFaux.provider);
 const registry = createRegistry();
 const gateSignal = defineSignal({ name: 'test.subagent-legacy-release', version: 1, schema: obj({ released: bool() }) });
 let harness: Harness | undefined;
 let service: ReturnType<typeof createSubagentService> | undefined;
 let childIsSleeping!: () => void;
 const childSleeping = new Promise<void>(resolve => { childIsSleeping = resolve; });
 try {
  const childGateExtension = defineExtension({
   name: 'test-subagent-legacy-gate',
   tools: [defineTool({
    name: 'wait_for_legacy_release', description: 'Wait until the test releases this child.', parameters: obj({}), replay: 'safe',
    execute: async (_args, api) => {
     if (api.wake) return { output: [{ type: 'text' as const, text: 'released' }] };
     childIsSleeping();
     return { kind: 'sleep' as const, signals: [gateSignal.key('release')], checkpoint: { phase: 'waiting' } };
    },
   })],
  });
  harness = await Harness.open(await openNodeSqliteStorage(join(dir, 'agent.sqlite')), { models, registry }, BACKGROUND_CONTEXT);
  service = createSubagentService({
   getHarness: async () => harness!, context: BACKGROUND_CONTEXT, profiles: DEFAULT_SUBAGENT_PROFILES, maxConcurrent: 2, workspace: () => dir,
   getBinding: (conversationId, context) => readSessionBinding(harness!, conversationId, context),
   getResearchState: async () => ({}),
   makeChildAgent: () => ({ model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [childGateExtension] }),
   watchConversation: async () => {},
   validateResourceRef: async (projectId, ref) => { if (projectId !== 'project-a' || ref !== 'evidence://e1') throw new ResourceAccessError('Missing test resource', 403); },
  });
  registry.install(service.extension);
  registry.install(childGateExtension);
  const parent = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: parentFaux.provider.id, modelId: parentFaux.models[0].id }, extensions: [service.extension] } }, BACKGROUND_CONTEXT);
  const child = await harness.createConversation({ ownership: { kind: 'ownerless' }, agent: { model: { provider: childFaux.provider.id, modelId: childFaux.models[0].id }, extensions: [childGateExtension] } }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, parent.id, { projectId: 'project-a', sessionId: 'session-legacy', policy: MAIN_CONTEXT_POLICY }, BACKGROUND_CONTEXT);
  await writeSessionBinding(harness, child.id, {
   projectId: 'project-a', sessionId: 'session-legacy', parentConversationId: String(parent.id), task: 'legacy queued task',
   policy: { ...MAIN_CONTEXT_POLICY, history: 'fresh', memory: 'none', resourceAccess: 'explicit', resourceRefs: [] },
  }, BACKGROUND_CONTEXT);
  childFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('wait_for_legacy_release', {}), { stopReason: 'toolUse' }),
   fauxAssistantMessage(validLiterature),
   fauxAssistantMessage(validLiterature),
  ]);
  const childConversation = await harness.conversation(child.id, BACKGROUND_CONTEXT);
  assert.ok(childConversation);
  const activeSubmission = await childConversation.submit({ type: 'input', content: 'hold the child busy', requestId: 'legacy-active' }, BACKGROUND_CONTEXT);
  await childSleeping;
  const queuedSubmission = await childConversation.submit({ type: 'input', content: 'legacy queued task', requestId: 'legacy-queued-submission' }, BACKGROUND_CONTEXT);
  assert.equal((await queuedSubmission.status(BACKGROUND_CONTEXT)).status, 'queued');
  await harness.commit(async tx => {
   const parentDoc = await tx.doc(SubagentsDoc, parent.id);
   parentDoc.children.push({
    conversationId: String(child.id), profile: 'literature', task: 'legacy queued task', mode: 'background', contextMode: 'fresh',
    status: 'queued', submissionId: String(queuedSubmission.id), createdAt: Date.now(), contextRefs: [],
   });
  }, BACKGROUND_CONTEXT);
  await service.restore(String(parent.id));
  const [restored] = await service.list(String(parent.id));
  assert.ok(restored?.requestId);
  assert.ok(restored.waitTaskId);
  const originalWaitTaskId = restored.waitTaskId;
  await service.restore(String(parent.id));
  assert.equal((await service.list(String(parent.id)))[0]?.waitTaskId, originalWaitTaskId);

  parentFaux.setResponses([
   fauxAssistantMessage(fauxToolCall('subagent_wait', { childConversationIds: [String(child.id)] }), { stopReason: 'toolUse' }),
   fauxAssistantMessage('The recovered legacy child completed.'),
  ]);
  const parentSubmission = await parent.submit({ type: 'input', content: 'wait for the queued legacy child' }, BACKGROUND_CONTEXT);
  const waitOutcome = parentSubmission.wait(BACKGROUND_CONTEXT);
  const deadline = Date.now() + 3_000;
  let legacyWaitSleeping = false;
  while (Date.now() < deadline) {
   const inspection = await harness.inspect(BACKGROUND_CONTEXT);
   legacyWaitSleeping = inspection.tasks.some(item => item.record.id === Number(originalWaitTaskId) && item.state.kind === 'sleeping');
   if (legacyWaitSleeping) break;
   await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(legacyWaitSleeping, true, 'the legacy queued submission parks a native task until its next status check');
  await harness.signal((await harness.inspect(BACKGROUND_CONTEXT)).tasks.find(item => item.record.conversationId === child.id && item.state.kind === 'sleeping')!.record.id as TaskId, gateSignal, 'release', { released: true }, BACKGROUND_CONTEXT);
  assert.equal((await waitOutcome).status, 'done');
  assert.equal((await activeSubmission.wait(BACKGROUND_CONTEXT)).status, 'done');
  const children = await service.list(String(parent.id));
  assert.equal(children.length, 1);
  assert.equal(children[0]?.conversationId, String(child.id));
  assert.equal(children[0]?.status, 'succeeded');
  assert.equal(childFaux.state.callCount, 3);
  assert.equal(parentFaux.state.callCount, 2);
 } finally {
  if (harness) await harness.close(BACKGROUND_CONTEXT);
  await rm(dir, { recursive: true, force: true });
 }
});
