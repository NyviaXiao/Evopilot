import type { Context } from '@earendil-works/chord/context';
import { AssistantEntry, UserEntry, SubmissionSettled, configure, defineExtension, defineTask, defineTool, type AgentChange, type Conversation, type ConversationId, type EntryId, type Harness, type JsonObject, type SubmissionId, type TaskId, type ToolExecutionApi } from '@earendil-works/pi-durable';
import { arr, obj, oneOf, opt, str } from '@earendil-works/pi-schema';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConversationBinding, HarnessCapability } from '../harness-policy.ts';
import { SessionBindingDoc } from '../session-binding.ts';
import { ResearchStateDoc } from '../context.ts';
import { ResourceAccessError } from '../resource-reader.ts';
import { selectSubagentResearchState, SubagentsDoc, type SubagentContextMode, type SubagentFieldType, type SubagentMode, type SubagentProfile, type SubagentRecord } from '../subagents.ts';

type SignalInput = { phase: 'signal'; key: string };
type SignalCheckpoint = { phase: 'signal'; key: string };
type WaitInput = { phase: 'wait'; targetTaskIds: number[]; legacySubmissionIds?: number[] };
type WaitCheckpoint = { phase: 'wait'; targetTaskIds: number[]; legacySubmissionIds?: number[] };
type TaskResult = { settled: true };

const submissionSignalTask = defineTask<SignalInput, SignalCheckpoint, TaskResult>({
 name: 'evopilot.subagent-submission-signal',
 version: 1,
 initial: input => ({ phase: 'signal', key: input.key }),
 phases: {
  signal: async (task, runtime, context) => {
   const signal = await runtime.readSignal(SubmissionSettled, task.state.checkpoint.key, context);
   if (signal?.kind === 'value') {
    await runtime.commit((_tx) => ({ status: 'terminal', outcome: { status: 'completed', result: { settled: true } } }), context);
   } else {
    await runtime.commit((_tx, current) => ({ status: 'sleeping', checkpoint: current.state.checkpoint, signals: [SubmissionSettled.key(current.state.checkpoint.key)] }), context);
   }
  },
 },
 abort: async (_task, runtime, context) => {
  await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted', reason: 'Subagent watcher was aborted.' } }), context);
 },
});

const nativeWaitTask = defineTask<WaitInput, WaitCheckpoint, TaskResult>({
 name: 'evopilot.subagent-native-wait',
 version: 1,
 initial: input => ({ phase: 'wait', targetTaskIds: input.targetTaskIds, ...(input.legacySubmissionIds ? { legacySubmissionIds: [...input.legacySubmissionIds] } : {}) }),
 phases: {
  wait: async (task, runtime, context) => {
   await runtime.commit(async (tx, current) => {
    const targetTaskIds = new Set(current.state.checkpoint.targetTaskIds.map(id => id as TaskId));
    let legacyPending = false;
    let legacyQueued = false;
    for (const id of current.state.checkpoint.legacySubmissionIds ?? []) {
     const submission = await tx.submission(id as SubmissionId);
     if (!submission) throw new Error(`Pi legacy subagent submission was not found: ${id}`);
     if (submission.status === 'queued') { legacyPending = true; legacyQueued = true; }
     if (submission.status === 'placed') {
      legacyPending = true;
      let cursor;
      do {
       const page = await tx.scanTasks({ conversationId: submission.conversationId }, 100, cursor);
       for (const childTask of page.items) if (childTask.state.status !== 'terminal') targetTaskIds.add(childTask.id);
       cursor = page.next;
      } while (cursor !== undefined);
     }
    }
    const records = await Promise.all([...targetTaskIds].map(id => tx.task(id)));
    if (records.some(record => record === undefined)) throw new Error('A native subagent wait target disappeared.');
    const pending = records.filter((record): record is NonNullable<typeof record> => record !== undefined && record.state.status !== 'terminal');
    const checkpoint = { phase: 'wait' as const, targetTaskIds: [...targetTaskIds].map(Number), ...(current.state.checkpoint.legacySubmissionIds ? { legacySubmissionIds: [...current.state.checkpoint.legacySubmissionIds] } : {}) };
    if (legacyPending && (legacyQueued || pending.length === 0)) return { status: 'sleeping', checkpoint, until: runtime.now() + 5_000 };
    if (pending.length) return { status: 'waiting', checkpoint, on: pending.map(record => record.id), policy: 'allSettled' };
    return { status: 'terminal', outcome: { status: 'completed', result: { settled: true } } };
   }, context);
  },
 },
 abort: async (_task, runtime, context) => {
  await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted', reason: 'Subagent wait was aborted.' } }), context);
 },
});

export interface SubagentServiceOptions {
 getHarness(): Promise<Harness>;
 context: Context;
 profiles: readonly SubagentProfile[];
 maxConcurrent: number;
 workspace(projectId: string): string;
 getBinding(conversationId: ConversationId, context: Context): Promise<ConversationBinding>;
 getResearchState(conversationId: ConversationId, context: Context): Promise<JsonObject>;
 makeChildAgent(profile: SubagentProfile, binding: ConversationBinding, requestId: string): AgentChange;
 watchConversation(conversation: Conversation, projectId: string, sessionId: string): Promise<void>;
 validateResourceRef(projectId: string, ref: string, context: Context, policy: ConversationBinding['policy'], conversationId?: ConversationId): Promise<void>;
 emit?(binding: ConversationBinding, type: string, data: JsonObject): void;
}

export interface SubagentService {
 extension: ReturnType<typeof defineExtension>;
 restore(parentConversationId: string): Promise<void>;
 launch(input: { conversationId: string; profile: string; task: string; mode?: SubagentMode; contextMode?: SubagentContextMode; requestId?: string; contextRefs?: string[] }): Promise<SubagentRecord>;
 list(parentConversationId: string): Promise<SubagentRecord[]>;
 get(parentConversationId: string, childConversationId: string): Promise<SubagentRecord>;
 wait(parentConversationId: string, childConversationIds: readonly string[]): Promise<SubagentRecord[]>;
 cancel(parentConversationId: string, childConversationId: string): Promise<SubagentRecord>;
 collect(parentConversationId: string, childConversationId: string): Promise<SubagentRecord>;
 getProfiles(): SubagentProfile[];
}

function piConversationId(value: string): ConversationId {
 const id = Number(value);
 if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error(`Invalid Pi conversation ID: ${value}`), { statusCode: 400 });
 return id as ConversationId;
}

function isRecord(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesType(value: unknown, type: SubagentFieldType): boolean {
 if (type === 'string') return typeof value === 'string';
 if (type === 'string[]') return Array.isArray(value) && value.every(item => typeof item === 'string');
 if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
 if (type === 'boolean') return typeof value === 'boolean';
 if (type === 'object') return isRecord(value);
 return Array.isArray(value) && value.every(isRecord);
}

function messageText(content: unknown): string {
 if (typeof content === 'string') return content;
 if (!Array.isArray(content)) return '';
 return content.flatMap(block => block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('');
}

function refsByKind(refs: readonly string[]): JsonObject {
 return {
  ...(refs.some(ref => ref.startsWith('dataset://')) ? { dataset_refs: refs.filter(ref => ref.startsWith('dataset://')) } : {}),
  ...(refs.some(ref => ref.startsWith('evidence://')) ? { evidence_refs: refs.filter(ref => ref.startsWith('evidence://')) } : {}),
  ...(refs.some(ref => ref.startsWith('artifact://')) ? { artifact_refs: refs.filter(ref => ref.startsWith('artifact://')) } : {}),
  ...(refs.some(ref => ref.startsWith('job://')) ? { active_job_refs: refs.filter(ref => ref.startsWith('job://')) } : {}),
 };
}

function resultFailure(record: SubagentRecord, answer: string, error: string): SubagentRecord {
 return { ...record, status: 'failed', answer, error, resultValidated: true };
}

function taskIdsFromInspection(inspection: Awaited<ReturnType<Harness['inspect']>>, conversationId: ConversationId): TaskId[] {
 return inspection.tasks.filter(item => item.record.conversationId === conversationId).map(item => item.record.id);
}

function textResult(value: unknown) {
 return { output: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

export function createSubagentService(options: SubagentServiceOptions): SubagentService {
 const profiles = new Map(options.profiles.map(profile => [profile.name, profile]));
 for (const profile of options.profiles) {
  const outputFieldTypes = profile.outputFieldTypes;
  if (!outputFieldTypes || Object.keys(outputFieldTypes).length !== profile.outputFields.length || profile.outputFields.some(field => !Object.hasOwn(outputFieldTypes, field))) {
   throw new Error(`Subagent profile ${profile.name} must declare a type for every output field.`);
  }
 }
 const backgroundLimit = options.maxConcurrent;

 async function persist(parentId: ConversationId, latest: readonly SubagentRecord[]) {
  const harness = await options.getHarness();
  await harness.commit(async tx => {
   const doc = await tx.doc(SubagentsDoc, parentId);
   for (const record of latest) {
    const index = doc.children.findIndex(child => child.requestId === record.requestId);
    if (index >= 0) doc.children[index] = { ...record };
   }
  }, options.context);
 }

 async function emitRecord(parentId: ConversationId, record: SubagentRecord, type = 'subagent.updated'): Promise<void> {
  if (!options.emit) return;
  const binding = await options.getBinding(parentId, options.context);
  options.emit(binding, type, {
   conversationId: record.conversationId,
   requestId: record.requestId ?? '',
   profile: record.profile,
   task: record.task,
   mode: record.mode,
   contextMode: record.contextMode,
   status: record.status,
   ...(record.result ? { result: record.result } : {}),
   ...(record.error ? { error: record.error } : {}),
  });
 }

 async function readRecord(parentId: ConversationId, conversationId: string): Promise<SubagentRecord> {
  const records = await list(String(parentId));
  const record = records.find(child => child.conversationId === conversationId);
  if (!record) throw Object.assign(new Error(`Subagent ${conversationId} is not a child of conversation ${parentId}.`), { statusCode: 404 });
  return record;
 }

 function childBinding(parent: ConversationBinding, parentConversationId: ConversationId, profile: SubagentProfile, task: string, contextMode: SubagentContextMode, refs: string[]): ConversationBinding {
  const allowed = new Set(parent.policy.capabilities);
  const capabilities = profile.capabilities.filter(capability => allowed.has(capability as HarnessCapability)) as HarnessCapability[];
  const parentRefs = new Set(parent.policy.resourceRefs);
  const resourceRefs = parent.policy.resourceAccess === 'explicit' ? refs.filter(ref => parentRefs.has(ref)) : refs;
  return {
   projectId: parent.projectId,
   sessionId: parent.sessionId,
   parentConversationId: String(parentConversationId),
   task,
   policy: {
    history: contextMode,
    memory: capabilities.includes('memory') && contextMode !== 'fresh' ? 'relevant' : 'none',
    memoryScopes: capabilities.includes('memory') ? [...parent.policy.memoryScopes] : [],
    resourceRefs,
    resourceAccess: contextMode === 'fresh' ? 'explicit' : parent.policy.resourceAccess,
    capabilities,
    readOnly: parent.policy.readOnly === true || profile.readOnly === true,
   },
  };
 }

 async function validateRefs(projectId: string, refs: readonly string[], binding: ConversationBinding, conversationId: ConversationId) {
  for (const ref of refs) await options.validateResourceRef(projectId, ref, options.context, binding.policy, conversationId);
 }

 async function validateOutput(record: SubagentRecord, answer: string, binding: ConversationBinding): Promise<SubagentRecord> {
  let parsed: unknown;
  try {
   parsed = JSON.parse(answer);
  } catch (error) {
   if (!(error instanceof SyntaxError)) throw error;
   return resultFailure(record, answer, 'Child result must be a JSON object matching its profile field types.');
  }
  if (!isRecord(parsed)) return resultFailure(record, answer, 'Child result must be a JSON object matching its profile field types.');
  const profile = profiles.get(record.profile);
  if (!profile) throw new Error(`Subagent profile is no longer configured: ${record.profile}`);
  const outputFieldTypes = profile.outputFieldTypes;
  if (!outputFieldTypes) throw new Error(`Subagent profile ${record.profile} has no output field types.`);
  const keys = Object.keys(parsed);
  if (keys.length !== profile.outputFields.length || profile.outputFields.some(field => !Object.hasOwn(parsed, field)) || keys.some(field => !profile.outputFields.includes(field))) {
   return resultFailure(record, answer, `Child result must contain only the profile fields: ${profile.outputFields.join(', ')}.`);
  }
  for (const [field, type] of Object.entries(outputFieldTypes)) {
   const value = parsed[field];
   if (!matchesType(value, type)) return resultFailure(record, answer, `Child result field ${field} must have type ${type}.`);
   if (field.endsWith('_refs')) {
    if (type !== 'string[]') return resultFailure(record, answer, `Reference field ${field} must have type string[].`);
    for (const ref of value as string[]) {
     try { await options.validateResourceRef(binding.projectId, ref, options.context, binding.policy, piConversationId(record.conversationId)); }
     catch (error) {
      if (!(error instanceof ResourceAccessError)) throw error;
      return resultFailure(record, answer, `Child result reference is unavailable to this conversation: ${ref}`);
     }
    }
   }
  }
  return { ...record, status: 'succeeded', answer, result: parsed as JsonObject, resultValidated: true };
 }

 async function collectRecord(record: SubagentRecord): Promise<SubagentRecord> {
  if (record.resultValidated || ['succeeded','failed','cancelled'].includes(record.status)) return record;
  if (!record.submissionId) return record;
  const harness = await options.getHarness();
  const submission = await harness.submission(Number(record.submissionId) as SubmissionId, options.context);
  if (!submission) throw new Error(`Pi subagent submission was not found: ${record.submissionId}`);
  const status = await submission.status(options.context);
  if (status.type !== 'input') throw new Error(`Unexpected Pi child submission type: ${status.type}`);
  let updated: SubagentRecord;
  if (status.status === 'queued') updated = { ...record, status: 'queued' };
  else if (status.status === 'placed') updated = { ...record, status: 'running' };
  else if (status.status === 'unanswered' && status.reason === 'aborted') updated = { ...record, status: 'cancelled', error: status.reason };
  else if (status.status === 'unanswered') updated = { ...record, status: 'failed', error: status.reason ?? 'Native child submission ended without an answer.' };
  else {
   const child = await harness.conversation(piConversationId(record.conversationId), options.context);
   if (!child) throw new Error(`Pi child conversation was not found: ${record.conversationId}`);
   const entry = await child.commit(tx => tx.entry(AssistantEntry, status.answer), options.context);
   if (!entry) throw new Error(`Pi child answer entry was not found: ${status.answer}`);
   const message = entry.model?.[0];
   const answer = messageText(message && 'content' in message ? message.content : '');
   updated = await validateOutput(record, answer, await options.getBinding(child.id, options.context));
  }
  return updated;
 }

 async function list(parentConversationId: string): Promise<SubagentRecord[]> {
  const harness = await options.getHarness();
  const parentId = piConversationId(parentConversationId);
  const records = await harness.snapshot(SubagentsDoc, parentId, options.context);
  const updated = await Promise.all((records?.children ?? []).map(collectRecord));
  const changed = updated.filter((record, index) => JSON.stringify(record) !== JSON.stringify(records!.children[index]));
  if (changed.length) {
   await persist(parentId, changed);
   await Promise.all(changed.map(record => emitRecord(parentId, record)));
  }
  return updated;
 }

 async function get(parentConversationId: string, childConversationId: string): Promise<SubagentRecord> {
  return readRecord(piConversationId(parentConversationId), childConversationId);
 }

 async function createNewChild(parentId: ConversationId, profile: SubagentProfile, task: string, mode: SubagentMode, contextMode: SubagentContextMode, requestId: string, contextRefs: string[], parentBinding: ConversationBinding, parentState: JsonObject, latestUserId: EntryId | undefined): Promise<{ record: SubagentRecord; created: boolean }> {
  const harness = await options.getHarness();
  await validateRefs(parentBinding.projectId, contextRefs, parentBinding, parentId);
  const binding = childBinding(parentBinding, parentId, profile, task, contextMode, contextRefs);
  const cwd = join(options.workspace(parentBinding.projectId), '.evopilot', 'subagents', createHash('sha256').update(`${parentId}:${requestId}`).digest('hex'));
  return harness.commit(async tx => {
   const parentDoc = await tx.doc(SubagentsDoc, parentId);
   const existing = parentDoc.children.find(child => child.requestId === requestId);
   if (existing) return { record: { ...existing }, created: false };
   const activeCount = parentDoc.children.filter(child => child.status === 'starting' || child.status === 'queued' || child.status === 'running').length;
   const limit = Math.min(backgroundLimit, profile.maxConcurrent ?? backgroundLimit);
   if (activeCount >= limit) throw Object.assign(new Error(`The subagent concurrency limit has been reached (${limit}).`), { statusCode: 409 });
   if (contextMode === 'fork' && !latestUserId) throw new Error('Fork context requires a committed user entry in the parent conversation.');
   const agent = { ...options.makeChildAgent(profile, binding, requestId), cwd, maxTurns: profile.maxTurns };
   const childRecord = contextMode === 'fork'
    ? await tx.forkConversation(parentId, latestUserId!, { ownership: { kind: 'ownerless' } })
    : await tx.createConversation({ ownership: { kind: 'ownerless' } });
   await configure(tx, childRecord.id, agent);
   const childBindingDoc = await tx.doc(SessionBindingDoc, childRecord.id);
   childBindingDoc.binding = { ...binding, parentConversationId: String(parentId) };
   const stateDoc = await tx.doc(ResearchStateDoc, childRecord.id);
   stateDoc.state = contextMode === 'fresh'
    ? { objective: task, ...refsByKind(binding.policy.resourceRefs) }
    : selectSubagentResearchState(parentState, contextMode);
   stateDoc.updatedAt = Date.now();
   const waitTaskId = await tx.createTask(submissionSignalTask, { phase: 'signal' as const, key: `subagent:${requestId}` }, { ownership: { kind: 'conversation' }, conversationId: parentId, background: true });
   const record: SubagentRecord = {
    conversationId: String(childRecord.id), requestId, profile: profile.name, task, mode, contextMode,
    status: 'starting', createdAt: Date.now(), contextRefs: binding.policy.resourceRefs, waitTaskId: String(waitTaskId),
   };
   parentDoc.children.push(record);
   return { record: { ...record }, created: true };
  }, options.context);
 }

 async function selectExistingOrCreate(input: { conversationId: string; profile: SubagentProfile; task: string; mode: SubagentMode; contextMode: SubagentContextMode; requestId: string; contextRefs: string[] }): Promise<SubagentRecord> {
  const harness = await options.getHarness();
  const parentId = piConversationId(input.conversationId);
  const parent = await harness.conversation(parentId, options.context);
  if (!parent) throw new Error(`Pi parent conversation was not found: ${input.conversationId}`);
  const parentBinding = await options.getBinding(parentId, options.context);
  await list(input.conversationId);
  const existing = (await harness.snapshot(SubagentsDoc, parentId, options.context))?.children.find(child => child.requestId === input.requestId);
  let record = existing;
  let created = false;
  if (!record) {
   const entries = await parent.entries({ order: 'descending' }, 100, undefined, options.context);
   const latestUser = entries.items.find(entry => UserEntry.is(entry));
   const parentState = input.contextMode === 'fresh' ? {} : await options.getResearchState(parentId, options.context);
   const createdChild = await createNewChild(parentId, input.profile, input.task, input.mode, input.contextMode, input.requestId, input.contextRefs, parentBinding, parentState, latestUser?.id);
   record = createdChild.record;
   created = createdChild.created;
  }
  if (record.profile !== input.profile.name || record.task !== input.task || record.mode !== input.mode || record.contextMode !== input.contextMode || JSON.stringify(record.contextRefs ?? []) !== JSON.stringify(input.contextRefs)) throw Object.assign(new Error(`Subagent request ID was reused with different input: ${input.requestId}`), { statusCode: 409 });
  const child = await harness.conversation(piConversationId(record.conversationId), options.context);
  if (!child) throw new Error(`Pi child conversation was not found: ${record.conversationId}`);
  const fallbackCwd = join(options.workspace(parentBinding.projectId), '.evopilot', 'subagents', createHash('sha256').update(`${parentId}:${input.requestId}`).digest('hex'));
  const persistedCwd = (await child.agent(options.context)).cwd;
  const cwd = persistedCwd ?? fallbackCwd;
  await mkdir(cwd, { recursive: true });
  let binding: ConversationBinding;
  const currentBinding = await harness.snapshot(SessionBindingDoc, child.id, options.context);
  binding = currentBinding?.binding?.parentConversationId === String(parentId)
   ? currentBinding.binding
   : childBinding(parentBinding, parentId, input.profile, record.task, record.contextMode, record.contextRefs);
  if (currentBinding?.binding !== binding) await harness.commit(async tx => { (await tx.doc(SessionBindingDoc, child.id)).binding = binding; }, options.context);
  await child.configure({ ...options.makeChildAgent(input.profile, binding, input.requestId), cwd, maxTurns: input.profile.maxTurns }, options.context);
  await options.watchConversation(child, binding.projectId, binding.sessionId);
  if (created) await emitRecord(parentId, record, 'subagent.started');
  const beforeSubmit = record;
  if (!record.waitTaskId) {
   let waitTaskId: TaskId | undefined;
   waitTaskId = await harness.commit(async tx => {
    const parentDoc = await tx.doc(SubagentsDoc, parentId);
    const current = parentDoc.children.find(candidate => candidate.requestId === input.requestId);
    if (!current) throw new Error(`Subagent record disappeared during recovery: ${input.requestId}`);
    if (current.waitTaskId) return Number(current.waitTaskId) as TaskId;
    const created = current.submissionId
     ? await tx.createTask(nativeWaitTask, { phase: 'wait' as const, targetTaskIds: [], legacySubmissionIds: [Number(current.submissionId)] }, { ownership: { kind: 'conversation' }, conversationId: parentId, background: true })
     : await tx.createTask(submissionSignalTask, { phase: 'signal' as const, key: `subagent:${input.requestId}` }, { ownership: { kind: 'conversation' }, conversationId: parentId, background: true });
    current.waitTaskId = String(created);
    return created;
   }, options.context);
   record = { ...record, waitTaskId: String(waitTaskId) };
  }
  if (!record.submissionId) {
   const notify = record.waitTaskId ? { taskId: Number(record.waitTaskId) as TaskId, key: `subagent:${input.requestId}` } : undefined;
   const submission = await child.submit({ type: 'input', content: input.task, requestId: `subagent:${input.requestId}`, ...(notify ? { notify } : {}) }, options.context);
   record = { ...record, submissionId: String(submission.id), status: 'running' };
  }
  if (JSON.stringify(record) !== JSON.stringify(beforeSubmit)) {
   await persist(parentId, [record]);
   await emitRecord(parentId, record);
  }
  return record;
 }

 async function launch(input: { conversationId: string; profile: string; task: string; mode?: SubagentMode; contextMode?: SubagentContextMode; requestId?: string; contextRefs?: string[] }): Promise<SubagentRecord> {
  const profile = profiles.get(input.profile);
  if (!profile) throw Object.assign(new Error(`Unknown subagent profile: ${input.profile}`), { statusCode: 400 });
  const contextMode = input.contextMode ?? profile.contextMode;
  const requestId = input.requestId ?? randomUUID();
  const record = await selectExistingOrCreate({ conversationId: input.conversationId, profile, task: input.task, mode: input.mode ?? 'foreground', contextMode, requestId, contextRefs: input.contextRefs ?? [] });
  if ((input.mode ?? 'foreground') === 'foreground') return (await wait(input.conversationId, [record.conversationId]))[0]!;
  return (await collect(input.conversationId, record.conversationId));
 }

 async function restore(parentConversationId: string): Promise<void> {
  const harness = await options.getHarness();
  const parentId = piConversationId(parentConversationId);
  const parentBinding = await options.getBinding(parentId, options.context);
  const initial = (await harness.snapshot(SubagentsDoc, parentId, options.context))?.children ?? [];
  for (const record of initial) {
   if (!profiles.has(record.profile)) throw new Error(`Cannot restore subagent ${record.conversationId}: profile ${record.profile} is not configured.`);
  }
  if (initial.some(record => !record.requestId)) {
   await harness.commit(async tx => {
    const doc = await tx.doc(SubagentsDoc, parentId);
    for (const record of doc.children) if (!record.requestId) record.requestId = `legacy:${record.conversationId}`;
   }, options.context);
  }
  const records = (await harness.snapshot(SubagentsDoc, parentId, options.context))?.children ?? [];
  for (const record of records) {
   const profile = profiles.get(record.profile)!;
   const requestId = record.requestId!;
   await selectExistingOrCreate({ conversationId: parentConversationId, profile, task: record.task, mode: record.mode, contextMode: record.contextMode, requestId, contextRefs: record.contextRefs ?? [] });
   const binding = await harness.snapshot(SessionBindingDoc, piConversationId(record.conversationId), options.context);
   if (binding?.binding?.parentConversationId !== String(parentId)) {
    await harness.commit(async tx => {
     const doc = await tx.doc(SessionBindingDoc, piConversationId(record.conversationId));
     if (!doc.binding) doc.binding = childBinding(parentBinding, parentId, profile, record.task, record.contextMode, record.contextRefs ?? []);
    }, options.context);
   }
  }
 }

 async function collect(parentConversationId: string, childConversationId: string): Promise<SubagentRecord> {
  const parentId = piConversationId(parentConversationId);
  const record = await readRecord(parentId, childConversationId);
  const updated = await collectRecord(record);
  if (JSON.stringify(updated) !== JSON.stringify(record)) {
   await persist(parentId, [updated]);
   await emitRecord(parentId, updated);
  }
  return updated;
 }

 async function wait(parentConversationId: string, childConversationIds: readonly string[]): Promise<SubagentRecord[]> {
  const records = await Promise.all(childConversationIds.map(childId => readRecord(piConversationId(parentConversationId), childId)));
  await Promise.all(records.map(async record => {
   if (!record.submissionId) throw new Error(`Subagent ${record.conversationId} has not submitted its task.`);
   const submission = await (await options.getHarness()).submission(Number(record.submissionId) as SubmissionId, options.context);
   if (!submission) throw new Error(`Pi subagent submission was not found: ${record.submissionId}`);
   return submission.wait(options.context);
  }));
  return Promise.all(records.map(record => collect(parentConversationId, record.conversationId)));
 }

 async function cancel(parentConversationId: string, childConversationId: string): Promise<SubagentRecord> {
  const record = await readRecord(piConversationId(parentConversationId), childConversationId);
  if (record.submissionId) {
   const harness = await options.getHarness();
   await harness.abortSubmission(Number(record.submissionId) as SubmissionId, options.context, piConversationId(record.conversationId));
  }
  const child = await (await options.getHarness()).conversation(piConversationId(record.conversationId), options.context);
  if (!child) throw new Error(`Pi child conversation was not found: ${record.conversationId}`);
  await child.abort(options.context);
  return collect(parentConversationId, childConversationId);
 }

 async function waitFromTool(childIds: readonly string[], api: ToolExecutionApi, context: Context) {
  const parentId = String(api.conversationId);
  const records = await Promise.all(childIds.map(childId => readRecord(api.conversationId, childId)));
  const targetIds = records.map(record => record.waitTaskId).filter((id): id is string => id !== undefined).map(id => Number(id) as TaskId);
  for (const record of records) {
   if (record.waitTaskId) continue;
   const childId = piConversationId(record.conversationId);
   targetIds.push(...taskIdsFromInspection(await (await options.getHarness()).inspect(context), childId));
  }
  if (!targetIds.length) return textResult(await Promise.all(records.map(record => collect(parentId, record.conversationId))));
  const waiterId = await api.createTask(nativeWaitTask, { phase: 'wait' as const, targetTaskIds: [...new Set(targetIds.map(Number))] }, { ownership: { kind: 'task', taskId: api.taskId }, key: `subagent-wait:${childIds.slice().sort().join(',')}` }, context);
  const waiter = await api.getTask(waiterId, context);
  if (!waiter || waiter.state.status !== 'terminal') return { kind: 'wait' as const, on: [waiterId], policy: 'allSettled' as const, checkpoint: { childIds: [...childIds] } };
  return textResult(await Promise.all(records.map(record => collect(parentId, record.conversationId))));
 }

 const extension = defineExtension({
  name: 'evopilot-subagent',
  tasks: [submissionSignalTask, nativeWaitTask],
  tools: [
   defineTool({
    name: 'subagent', description: 'Launch a native child agent. Background and parallel launches return a task ID; use subagent_wait or subagent_collect to receive the result.',
    parameters: obj({ profile: str(), task: str(), mode: opt(oneOf(['foreground', 'parallel', 'background'] as const)), contextMode: opt(oneOf(['fresh', 'selective', 'fork'] as const)), contextRefs: opt(arr(str())) }), replay: 'safe', executionMode: 'parallel',
    execute: async ({ profile, task, mode, contextMode, contextRefs }, api, context) => {
     const selectedProfile = profiles.get(profile);
     if (!selectedProfile) throw Object.assign(new Error(`Unknown subagent profile: ${profile}`), { statusCode: 400 });
     const record = await selectExistingOrCreate({ conversationId: String(api.conversationId), profile: selectedProfile, task, mode: mode ?? 'foreground', contextMode: contextMode ?? selectedProfile.contextMode, requestId: `tool:${api.taskId}`, contextRefs: contextRefs ?? [] });
     await api.details({ conversationId: record.conversationId, profile, mode: mode ?? 'foreground', contextMode: record.contextMode }, context);
     if ((mode ?? 'foreground') === 'foreground') return waitFromTool([record.conversationId], api, context);
     return textResult(record);
    },
   }),
   defineTool({ name: 'subagent_list', description: 'List native child tasks for this parent conversation.', parameters: obj({}), replay: 'safe', execute: async (_args, api) => textResult(await list(String(api.conversationId))) }),
   defineTool({ name: 'subagent_get', description: 'Read one child task status, structured result, and references.', parameters: obj({ childConversationId: str() }), replay: 'safe', execute: async ({ childConversationId }, api) => textResult(await get(String(api.conversationId), childConversationId)) }),
   defineTool({ name: 'subagent_wait', description: 'Durably wait for one or more child tasks and collect their results.', parameters: obj({ childConversationIds: arr(str()) }), replay: 'safe', execute: async ({ childConversationIds }, api, context) => waitFromTool(childConversationIds, api, context) }),
   defineTool({ name: 'subagent_collect', description: 'Collect a completed child result without waiting.', parameters: obj({ childConversationId: str() }), replay: 'safe', execute: async ({ childConversationId }, api) => textResult(await collect(String(api.conversationId), childConversationId)) }),
   defineTool({ name: 'subagent_cancel', description: 'Cancel a child conversation. This does not claim that independent scientific jobs were stopped.', parameters: obj({ childConversationId: str() }), replay: 'safe', execute: async ({ childConversationId }, api) => textResult(await cancel(String(api.conversationId), childConversationId)) }),
  ],
 });

 return { extension, restore, launch, list, get, wait, cancel, collect, getProfiles: () => [...options.profiles] };
}
