import { createHash } from 'node:crypto';
import type { Context } from '@earendil-works/chord/context';
import { CompactionTask, defineExtension, defineTool, hook, type ConversationId, type Extension } from '@earendil-works/pi-durable';
import { num, obj, opt, str } from '@earendil-works/pi-schema';
import type { ConversationBinding } from '../harness-policy.ts';
import type { MemoryStore } from '../memory.ts';

export interface MemoryExtensionOptions {
 storeForProject(projectId: string): Promise<MemoryStore>;
 getBinding(conversationId: ConversationId, context: Context): Promise<ConversationBinding>;
 readOnly?: boolean;
 onEvent?(binding: ConversationBinding, type: string, data: Record<string, unknown>): void;
}

function textResult(value: unknown) {
 return { output: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

function plainMessageText(content: unknown): string {
 if (typeof content === 'string') return content;
 if (!Array.isArray(content)) return '';
 return content.flatMap((block) => block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('\n');
}

export function createMemoryExtension(options: MemoryExtensionOptions): Extension {
 const bindingFor = (conversationId: ConversationId, context: Context) => options.getBinding(conversationId, context);
 const checkAccess = async (conversationId: ConversationId, context: Context, requestedScope?: string, write = false) => {
  const binding = await bindingFor(conversationId, context);
  if (!binding.policy.capabilities.includes('memory')) throw new Error('This conversation is not authorized to use memory.');
  if (!binding.policy.memoryScopes.length) throw new Error('This conversation has no authorized memory scopes.');
  if (write && (options.readOnly || binding.policy.readOnly)) throw new Error('This conversation has read-only memory access.');
  const scopes = requestedScope !== undefined ? [requestedScope] : binding.policy.memoryScopes;
  if (scopes.some((scope) => !binding.policy.memoryScopes.includes(scope))) throw new Error(`Memory scope is not authorized: ${requestedScope}`);
  return { binding, scopes };
 };
 const defaultScope = (scopes: string[]) => scopes.includes('project') ? 'project' : scopes[0]!;

 const searchMemory = defineTool({
  name: 'search_memory',
  description: 'Search authorized project or explicitly shared memory for reusable research decisions and methods.',
  parameters: obj({ query: str(), scope: opt(str()), limit: opt(num()) }),
  replay: 'safe', deferred: true,
  execute: async ({ query, scope, limit }, api, context) => {
   const { binding, scopes } = await checkAccess(api.conversationId, context, scope);
   const store = await options.storeForProject(binding.projectId);
   const hits = await store.search(query, { scopes, ...(limit === undefined ? {} : { limit }) });
   options.onEvent?.(binding, 'memory.searched', {conversationId:String(api.conversationId),taskId:String(api.taskId), resultCount: hits.length, scopes });
   return textResult(hits);
  },
 });
 const getMemory = defineTool({
  name: 'get_memory',
  description: 'Read one authorized memory item by the stable ID returned from memory search.',
  parameters: obj({ id: str(), scope: opt(str()) }),
  replay: 'safe', deferred: true,
  execute: async ({ id, scope }, api, context) => {
   const { binding, scopes } = await checkAccess(api.conversationId, context, scope);
   const store = await options.storeForProject(binding.projectId);
   const record = await store.get(id, scope ?? defaultScope(scopes));
   options.onEvent?.(binding, 'memory.read', {conversationId:String(api.conversationId),taskId:String(api.taskId), id, scope: record?.scope ?? scope ?? defaultScope(scopes), found: Boolean(record) });
   return textResult(record);
  },
 });
 const saveMemory = defineTool({
  name: 'save_memory',
  description: 'Save a concise, reusable research decision or method. Do not save whole conversations, temporary job status, or unconfirmed hypotheses.',
  parameters: obj({ id: opt(str()), content: str(), scope: opt(str()), supersedesKey: opt(str()) }),
  replay: 'safe', deferred: true,
  execute: async ({ id, content, scope, supersedesKey }, api, context) => {
   const { binding, scopes } = await checkAccess(api.conversationId, context, scope, true);
   const authorizedScope = scope ?? defaultScope(scopes);
   const stableId = id ?? `curated/${createHash('sha256').update(content.trim()).digest('hex').slice(0, 24)}`;
   const store = await options.storeForProject(binding.projectId);
   const current = await store.get(stableId, authorizedScope);
   if (current?.content === content.trim()) return textResult({ id: stableId, scope: authorizedScope, saved: false, reason: 'already-present' });
   await store.upsert({
    id: stableId,
    content,
    scope: authorizedScope,
    source: {
     origin: 'agent',
     sessionId: binding.sessionId,
     conversationId: String(api.conversationId),
     ...(binding.task ? { task: binding.task } : {}),
     ...(supersedesKey ? { supersedesKey } : {}),
    },
   });
   options.onEvent?.(binding, 'memory.saved', {conversationId:String(api.conversationId),taskId:String(api.taskId), id: stableId, scope: authorizedScope });
   return textResult({ id: stableId, scope: authorizedScope, saved: true });
  },
 });
 const updateMemory = defineTool({
  name: 'update_memory',
  description: 'Correct one existing memory by stable ID; the previous wording is retained as an explicit history item.',
  parameters: obj({ id: str(), content: str(), scope: opt(str()) }),
  replay: 'safe', deferred: true,
  execute: async ({ id, content, scope }, api, context) => {
   const { binding, scopes } = await checkAccess(api.conversationId, context, scope, true);
   const authorizedScope = scope ?? defaultScope(scopes);
   const store = await options.storeForProject(binding.projectId);
   const previous = await store.get(id, authorizedScope);
   await store.update({
    id,
    content,
    scope: authorizedScope,
    source: { origin: 'agent', sessionId: binding.sessionId, conversationId: String(api.conversationId), ...(binding.task ? { task: binding.task } : {}) },
   });
   if (previous?.content !== content.trim()) options.onEvent?.(binding, 'memory.updated', {conversationId:String(api.conversationId),taskId:String(api.taskId), id, scope: authorizedScope });
   return textResult({ id, scope: authorizedScope, updated: true });
  },
 });
 const deleteMemory = defineTool({
  name: 'delete_memory',
  description: 'Delete one explicitly identified memory within an authorized scope.',
  parameters: obj({ id: str(), scope: opt(str()) }),
  replay: 'safe', deferred: true,
  execute: async ({ id, scope }, api, context) => {
   const { binding, scopes } = await checkAccess(api.conversationId, context, scope, true);
   const authorizedScope = scope ?? defaultScope(scopes);
   const store = await options.storeForProject(binding.projectId);
   const previous = await store.get(id, authorizedScope);
   await store.delete(id, authorizedScope);
   if (previous) options.onEvent?.(binding, 'memory.deleted', {conversationId:String(api.conversationId),taskId:String(api.taskId), id, scope: authorizedScope });
   return textResult({ id, scope: authorizedScope, deleted: true });
  },
 });
 const memoryFlush = options.readOnly ? undefined : hook(CompactionTask, {
  beforeCompact: async ({ messages }, api, context) => {
   const binding = await options.getBinding(api.conversationId, context);
   if (binding.parentConversationId || binding.policy.readOnly || !binding.policy.capabilities.includes('memory') || !binding.policy.memoryScopes.includes('project')) return undefined;
   const candidates: string[] = [];
   for (const message of messages) {
    if (message.role !== 'user') continue;
    for (const line of plainMessageText(message.content).split(/\r?\n/u)) {
     const explicit = line.match(/^\s*(?:please\s+)?remember(?:\s+that)?(?:\s*[:：,-]\s*|\s+)(.+)\s*$/iu)
      ?? line.match(/^\s*(?:请)?记住[：:，,\s]*(.+)\s*$/u);
     const candidate = explicit?.[1]?.trim();
     if (candidate && !/^(?:not\b|don't\b|do not\b|不要|别)/iu.test(candidate)) candidates.push(candidate);
    }
   }
   if (!candidates.length) return undefined;
   const store = await options.storeForProject(binding.projectId);
   const savedIds: string[] = [];
   for (const content of new Set(candidates)) {
    const id = `curated/${createHash('sha256').update(content).digest('hex').slice(0, 24)}`;
    if ((await store.get(id, 'project'))?.content === content) continue;
    await store.upsert({
     id,
     scope: 'project',
     content,
     source: {
      origin: 'owner',
      sessionId: binding.sessionId,
      conversationId: String(api.conversationId),
      ...(binding.task ? { task: binding.task } : {}),
     },
    });
    savedIds.push(id);
   }
   if (savedIds.length) options.onEvent?.(binding, 'memory.flushed', {conversationId:String(api.conversationId),taskId:String(api.taskId), ids: savedIds, scope: 'project' });
   return undefined;
  },
 });

 return defineExtension({
  name: options.readOnly ? 'evopilot-memory-readonly' : 'evopilot-memory',
  namespace: {
   name: 'memory',
   description: 'Search and curate authorized research memory.',
   instructions: 'Use search and get before changing an existing memory. Save only durable, reusable decisions or methods. Use update for explicit corrections so the previous wording stays linked as history. Project scopes stay isolated.',
  },
  tools: options.readOnly ? [searchMemory, getMemory] : [searchMemory, getMemory, saveMemory, updateMemory, deleteMemory],
  ...(memoryFlush ? { hooks: [memoryFlush] } : {}),
 });
}
