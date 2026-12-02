import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { CompactionTask, createRegistry } from '@earendil-works/pi-durable';
import { createMemoryExtension } from '../agent/extensions/memory.ts';
import { MAIN_CONTEXT_POLICY, type ConversationBinding } from '../agent/harness-policy.ts';
import { openMemoryStore } from '../agent/memory.ts';

type TestTool = { name: string; execute(args: Record<string, unknown>, api: { conversationId: string }, context: unknown): Promise<{ output: Array<{ text: string }> }> };

function toolMap(extension: { tools?: readonly unknown[] }): Map<string, TestTool> {
 return new Map((extension.tools ?? []).map((tool) => {
  const typed = tool as TestTool;
  return [typed.name, typed];
 }));
}

function resultText(result: { output: Array<{ text: string }> }): string {
 return result.output[0]!.text;
}

test('memory tools use the binding project and authorized scopes for every action', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-extension-'));
 const store = await openMemoryStore(workspace);
 await store.upsert({ id: 'methods/ld', content: 'LD pruning precedes PCA.' });
 let binding: ConversationBinding = {
  projectId: 'bound-project', sessionId: 'session-1', task: 'Analyze a cohort',
  policy: { ...MAIN_CONTEXT_POLICY, memory: 'none', memoryScopes: ['project'] },
 };
 const events: Array<{ type: string; data: Record<string, unknown> }> = [];
 const extension = createMemoryExtension({
  storeForProject(projectId) {
   assert.equal(projectId, 'bound-project');
   return Promise.resolve(store);
  },
  async getBinding(conversationId) {
   assert.equal(String(conversationId), 'conversation-1');
   return binding;
  },
  onEvent(_binding, type, data) { events.push({ type, data }); },
 });
 const tools = toolMap(extension);
 const api = { conversationId: 'conversation-1' };
 try {
  const searched = JSON.parse(resultText(await tools.get('search_memory')!.execute({ query: 'LD' }, api, BACKGROUND_CONTEXT))) as Array<{ id: string; scope: string }>;
  assert.equal(searched[0]?.id, 'methods/ld');
  assert.equal(searched[0]?.scope, 'project');

  await assert.rejects(tools.get('search_memory')!.execute({ query: 'LD', scope: 'user' }, api, BACKGROUND_CONTEXT), /not authorized/);
  await assert.rejects(tools.get('get_memory')!.execute({ id: 'methods/ld', scope: 'user' }, api, BACKGROUND_CONTEXT), /not authorized/);

  const saved = JSON.parse(resultText(await tools.get('save_memory')!.execute({ content: 'Use LD pruning before PCA.' }, api, BACKGROUND_CONTEXT))) as { id: string; saved: boolean };
  assert.equal(saved.saved, true);
  const record = await store.get(saved.id, 'project');
  assert.equal(record?.source.sessionId, 'session-1');
  assert.equal(record?.source.conversationId, 'conversation-1');
  assert.equal(record?.source.task, 'Analyze a cohort');
  const duplicate = JSON.parse(resultText(await tools.get('save_memory')!.execute({ content: 'Use LD pruning before PCA.' }, api, BACKGROUND_CONTEXT))) as { saved: boolean };
  assert.equal(duplicate.saved, false);
  assert.ok(events.some((event) => event.type === 'memory.searched' && event.data.resultCount === 1));
  assert.ok(events.some((event) => event.type === 'memory.saved' && event.data.id === saved.id));
  assert.ok(events.every((event) => !('query' in event.data) && !('content' in event.data)));

  binding = { ...binding, policy: { ...binding.policy, readOnly: true } };
  await assert.rejects(tools.get('update_memory')!.execute({ id: saved.id, content: 'Use a different rule.' }, api, BACKGROUND_CONTEXT), /read-only/);
  await assert.rejects(tools.get('delete_memory')!.execute({ id: saved.id }, api, BACKGROUND_CONTEXT), /read-only/);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('read-only memory extension does not publish write tools and absent capability denies reads', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-extension-readonly-'));
 const store = await openMemoryStore(workspace);
 let binding: ConversationBinding = {
  projectId: 'project-a', sessionId: 'session-a',
  policy: { ...MAIN_CONTEXT_POLICY, memoryScopes: ['project'] },
 };
 try {
  const extension = createMemoryExtension({
   storeForProject: async () => store,
   getBinding: async () => binding,
   readOnly: true,
  });
  assert.deepEqual([...toolMap(extension).keys()], ['search_memory', 'get_memory']);

  const registry = createRegistry();
  registry.install(createMemoryExtension({ storeForProject: async () => store, getBinding: async () => binding }));
  registry.install(extension);
  assert.deepEqual(registry.snapshot().installed().map(({ name }) => name), ['evopilot-memory', 'evopilot-memory-readonly']);
  assert.equal(registry.snapshot().tools().filter(({ tool }) => tool.name === 'search_memory').length, 2);

  binding = { ...binding, policy: { ...binding.policy, capabilities: [] } };
  await assert.rejects(toolMap(extension).get('search_memory')!.execute({ query: 'LD' }, { conversationId: 'conversation-a' }, BACKGROUND_CONTEXT), /not authorized/);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('native compaction flush saves only an explicitly requested durable user memory', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-flush-'));
 const store = await openMemoryStore(workspace);
 const binding: ConversationBinding = {
  projectId: 'project-a', sessionId: 'session-a', task: 'Run the current analysis',
  policy: { ...MAIN_CONTEXT_POLICY, memory: 'none', memoryScopes: ['project'] },
 };
 const events: Array<{ type: string; data: Record<string, unknown> }> = [];
 const extension = createMemoryExtension({
  storeForProject: async () => store,
  getBinding: async () => binding,
  onEvent(_binding, type, data) { events.push({ type, data }); },
 });
 try {
  const registration = extension.hooks?.find((candidate) => candidate.task === CompactionTask.definition.name) as unknown as { handlers: { beforeCompact?: unknown } } | undefined;
  assert.ok(registration, 'the Memory extension must hook Pi Durable CompactionTask');
  const beforeCompact = registration.handlers.beforeCompact as (input: unknown, api: { conversationId: string }, context: unknown) => Promise<unknown>;
  const api = { conversationId: 'conversation-a' };

  await beforeCompact({ messages: [{ role: 'user', content: 'The sample dataset has 24 individuals.' }] }, api, BACKGROUND_CONTEXT);
  assert.deepEqual(await store.search('24 individuals'), []);

  await beforeCompact({ messages: [
   { role: 'user', content: '请记住这个项目的参考基因组采用 GRCh38。' },
   { role: 'assistant', content: 'I will keep that in mind.' },
  ] }, api, BACKGROUND_CONTEXT);
  const saved = await store.search('GRCh38');
  assert.equal(saved[0]?.text.trimEnd(), '这个项目的参考基因组采用 GRCh38。');
  assert.equal(saved[0]?.source.origin, 'owner');
  assert.equal(saved[0]?.source.conversationId, 'conversation-a');
  assert.equal(saved[0]?.source.task, 'Run the current analysis');
  assert.ok(events.some((event) => event.type === 'memory.flushed' && Array.isArray(event.data.ids)));
  binding.parentConversationId='parent-conversation';
  await beforeCompact({messages:[{role:'user',content:'Remember CHILD_TASK_ONLY information.'}]},api,BACKGROUND_CONTEXT);
  assert.deepEqual(await store.search('CHILD_TASK_ONLY'),[],'a delegated user-role task is not an owner-authored memory request');
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});
