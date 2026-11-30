import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context';
import { Harness, AssistantEntry, UserEntry, ToolTask, configure, createRegistry, defineExtension, defineSignal, defineTool, section } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { createCodingTools } from '@earendil-works/pi-durable/tools';
import { createModels, type Models, type MutableModels, type Provider } from '@earendil-works/pi-ai';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { arr, map, num, obj, oneOf, opt, str, unknown } from '@earendil-works/pi-schema';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { AgentServices, ExecutionSpec, Job } from '../contracts/index.ts';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import type { Conversation, ConversationId, EntryId, EntryRecord, ModelRef, ConversationView } from '@earendil-works/pi-durable';
import { discoverSkills, readMemory, readSkill, readSkillResource, saveMemory, searchMemory, type SkillSummary } from './resources.ts';

const CONTEXT = BACKGROUND_CONTEXT;
const JOB_COMPLETED = defineSignal({ name: 'evopilot.job-completed', version: 1, schema: obj({ jobId: str() }) });
const DEFAULT_SKILLS_ROOT = fileURLToPath(new URL('../skills/', import.meta.url));
const MAX_TOOL_OUTPUT_CHARS = 24_000;

export interface AgentRuntimeOptions {
 dataDir: string;
 services: AgentServices;
 model?: ModelRef | null;
 models?: Models;
 providers?: readonly Provider[];
 sessions?: readonly { projectId: string; sessionId: string; conversationId: string }[];
 researchState?: (projectId: string) => Record<string, unknown>;
 listJobs?: (projectId: string) => Job[];
 skillsRoot?: string;
 allowHostExecution?: boolean;
}

export interface AgentReadiness {
 ready: boolean;
 provider?: string;
 model?: string;
 message?: string;
 hostExecutionEnabled: boolean;
}

export interface RuntimeEvent {
 type: string;
 data: unknown;
}

export interface AgentRuntime {
 status(): Promise<AgentReadiness>;
 start(): Promise<void>;
 openSession(input: { projectId: string; sessionId: string; conversationId?: string }): Promise<string>;
 runAgent(input: { projectId: string; sessionId: string; conversationId: string; prompt: string; requestId?: string; onEvent?: (event: RuntimeEvent) => void }): Promise<{ requestId: string; answer: string }>;
 contextControl(input: { conversationId: string; action: 'compact' | 'reset' }): Promise<void>;
 signalJobComplete(jobId: string): Promise<number>;
 listSkills(projectId: string): Promise<SkillSummary[]>;
 readSkill(projectId: string, name: string): Promise<{ content: string; path: string }>;
 readSkillResource(projectId: string, name: string, path: string): Promise<string>;
 readMemory(projectId: string): Promise<string>;
 saveMemory(projectId: string, content: string): Promise<void>;
 close(): Promise<void>;
}

function messageText(content: unknown): string {
 if (typeof content === 'string') return content;
 if (!Array.isArray(content)) return '';
 return content.flatMap((block) => block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('');
}

function terminal(job: Job): boolean {
 return job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled' || job.status === 'unknown';
}

function jobSummary(job: Job): string {
 return JSON.stringify({ id: job.id, status: job.status, exitCode: job.exitCode, error: job.error, logPath: job.logPath, receiptPath: job.receiptPath }, null, 2);
}

function textResult(value: unknown) {
 const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
 if (text.length <= MAX_TOOL_OUTPUT_CHARS) return { output: [{ type: 'text' as const, text }] };
 return { output: [{ type: 'text' as const, text: `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[Tool output truncated; ${text.length - MAX_TOOL_OUTPUT_CHARS} characters omitted. Use the relevant job, artifact, or file-reading tool for more.]` }] };
}

function boundedContextJson(value: unknown, limit: number): string {
 const text = JSON.stringify(value, null, 2);
 return text.length <= limit ? text : `${text.slice(0, limit)}\n[Context summary truncated; ${text.length - limit} characters omitted.]`;
}

function configuredModels(providers: readonly Provider[], selectedProvider?: string): Models {
 const models: MutableModels = createModels();
 if (selectedProvider === 'openai') models.setProvider(openaiProvider());
 if (selectedProvider === 'anthropic') models.setProvider(anthropicProvider());
 for (const provider of providers) models.setProvider(provider);
 return models;
}

function piConversationId(value: string): ConversationId {
 const id = Number(value);
 if (!Number.isSafeInteger(id) || id < 1) throw new Error(`Invalid Pi conversation ID: ${value}`);
 return id as ConversationId;
}

export function createAgentRuntime(options: AgentRuntimeOptions): AgentRuntime {
 const model = options.model ?? undefined;
 const models = options.models ?? configuredModels(options.providers ?? [], model?.provider);
 const allowHostExecution = options.allowHostExecution ?? false;
 const skillsRoot = resolve(options.skillsRoot ?? DEFAULT_SKILLS_ROOT);
 const registry = createRegistry();
 const projectsByWorkspace = new Map<string, { projectId: string; sessionId: string }>();
 const conversations = new Map<string, { projectId: string; sessionId: string }>();
 const conversationListeners = new Map<string, Set<(event: RuntimeEvent) => void>>();
 const conversationWatchSetup = new Map<string, Promise<() => Promise<unknown>>>();
 const emittedAssistantEntries = new Set<string>();
 for (const session of options.sessions ?? []) {
  projectsByWorkspace.set(resolve(options.services.workspace(session.projectId)), session);
  conversations.set(session.conversationId, session);
 }
 let harness: Awaited<ReturnType<typeof Harness.open>> | undefined;
 let openingHarness: Promise<NonNullable<typeof harness>> | undefined;

 const inspectDatasetTool = defineTool({
  name: 'inspect_dataset', description: 'Inspect a dataset file and report its actual format and metadata.',
  parameters: obj({ path: str() }), replay: 'safe',
  execute: async ({ path }, api, context) => textResult(await options.services.inspectDataset(await projectFor(api.conversationId, context), path)),
 });
 const inspectEnvironmentTool = defineTool({
  name: 'inspect_environment', description: 'Inspect the available Node, Python, R, and scientific software environment.',
  parameters: obj({}), replay: 'safe',
  execute: async (_args, _api, _context) => textResult(await options.services.inspectEnvironment()),
 });
 const submitJobTool = defineTool({
  name: 'submit_job', description: 'Submit an idempotent scientific job to the execution service and return its job ID.',
  parameters: obj({
   command: str(), args: arr(str()), cpus: num(), idempotencyKey: opt(str()), cwd: opt(str()), memoryMb: opt(num()),
   outputs: opt(arr(str())), inputs: opt(arr(str())), parameters: opt(map(unknown())),
  }), replay: 'safe',
  execute: async (args, api, context) => {
   const { projectId, sessionId } = await contextFor(api.conversationId, context);
   const idempotencyKey = await api.memo('evopilot.submit-job.idempotency-key', args.idempotencyKey ?? randomUUID(), context);
   const spec: ExecutionSpec = {
    projectId, sessionId, command: args.command, args: args.args, cpus: args.cpus,
    idempotencyKey,
    cwd: args.cwd ?? options.services.workspace(projectId),
    ...(args.memoryMb !== undefined ? { memoryMb: args.memoryMb } : {}),
    ...(args.outputs !== undefined ? { outputs: args.outputs } : {}),
    ...(args.inputs !== undefined ? { inputs: args.inputs } : {}),
    ...(args.parameters !== undefined ? { parameters: args.parameters } : {}),
   };
   const job = await options.services.submitJob(spec);
   await api.details({ jobId: job.id, status: job.status }, context);
   return textResult(jobSummary(job));
  },
 });
 const waitJobTool = defineTool({
  name: 'wait_job', description: 'Wait durably for a scientific job to finish without model polling.',
  parameters: obj({ jobId: str() }), replay: 'safe',
  execute: async ({ jobId }, api, context) => {
   const job = options.services.getJob(jobId);
   if (terminal(job)) return textResult(jobSummary(job));
   const attempt = (api.checkpoint as { attempt?: number } | undefined)?.attempt ?? 0;
   return { kind: 'sleep', signals: [JOB_COMPLETED.key(`job:${jobId}:${attempt}`)], checkpoint: { jobId, attempt } };
  },
 });
 const getJobTool = defineTool({
  name: 'get_job', description: 'Read the current persisted state of a scientific job.',
  parameters: obj({ jobId: str() }), replay: 'safe',
  execute: async ({ jobId }) => textResult(options.services.getJob(jobId)),
 });
 const cancelJobTool = defineTool({
  name: 'cancel_job', description: 'Cancel a scientific job.',
  parameters: obj({ jobId: str() }),
  execute: async ({ jobId }) => textResult(await options.services.cancelJob(jobId)),
 });
 const getJobLogsTool = defineTool({
  name: 'get_job_logs', description: 'Read the retained output from a scientific job.',
  parameters: obj({ jobId: str() }), replay: 'safe',
  execute: async ({ jobId }) => textResult(await options.services.getJobLogs(jobId)),
 });
 const listArtifactsTool = defineTool({
  name: 'list_artifacts', description: 'List recorded artifacts for this research project.',
  parameters: obj({}), replay: 'safe',
  execute: async (_args, api, context) => textResult(options.services.listArtifacts(await projectFor(api.conversationId, context))),
 });
 const inspectArtifactTool = defineTool({
  name: 'inspect_artifact', description: 'Inspect a recorded artifact and its provenance.',
  parameters: obj({ artifactId: str() }), replay: 'safe',
  execute: async ({ artifactId }) => textResult(await options.services.inspectArtifact(artifactId)),
 });
 const validateResultTool = defineTool({
  name: 'validate_result', description: 'Check a result file and report the observed validation level.',
  parameters: obj({ path: str() }), replay: 'safe',
  execute: async ({ path }, api, context) => textResult(await options.services.validateResult(await projectFor(api.conversationId, context), path)),
 });
 const searchPapersTool = defineTool({
  name: 'search_papers', description: 'Search the project literature service for papers relevant to the query.',
  parameters: obj({ query: str() }), replay: 'safe',
  execute: async ({ query }, api, context) => textResult(await options.services.searchPapers(await projectFor(api.conversationId, context), query)),
 });
 const readPaperTool = defineTool({
  name: 'read_paper', description: 'Read a paper record or an available open full text.',
  parameters: obj({ id: str() }), replay: 'safe',
  execute: async ({ id }, api, context) => textResult(await options.services.readPaper(await projectFor(api.conversationId, context), id)),
 });
 const listSkillsTool = defineTool({
  name: 'list_skills', description: 'Discover available skills by name, description, and path before loading one.',
  parameters: obj({}), replay: 'safe',
  execute: async (_args, api, context) => textResult(await listSkills(await projectFor(api.conversationId, context))),
 });
 const readSkillTool = defineTool({
  name: 'read_skill', description: 'Load the full instructions for one discovered skill.',
  parameters: obj({ name: str() }), replay: 'safe',
  execute: async ({ name }, api, context) => textResult(await readSkillForProject(await projectFor(api.conversationId, context), name)),
 });
 const readSkillResourceTool = defineTool({
  name: 'read_skill_resource', description: 'Load a referenced file from a discovered skill when its instructions require it.',
  parameters: obj({ name: str(), path: str() }), replay: 'safe',
  execute: async ({ name, path }, api, context) => textResult(await readSkillResourceForProject(await projectFor(api.conversationId, context), name, path)),
 });
 const searchMemoryTool = defineTool({
  name: 'search_memory', description: 'Search project Markdown memory for relevant decisions and prior experience.',
  parameters: obj({ query: str() }), replay: 'safe',
  execute: async ({ query }, api, context) => textResult(await searchMemory(options.services.workspace(await projectFor(api.conversationId, context)), query)),
 });
 const saveMemoryTool = defineTool({
  name: 'save_memory', description: 'Append a concise, useful research preference or decision to project memory.',
  parameters: obj({ content: str() }),
   execute: async ({ content }, api, context) => {
   await saveMemory(options.services.workspace(await projectFor(api.conversationId, context)), content);
   return textResult('Saved to project memory.');
  },
 });

 const contextExtension = defineExtension({
  name: 'evopilot-research-context',
  sections: [section('research-context', async (input, context) => {
   const project = projectsByWorkspace.get(resolve(input.env?.cwd ?? ''));
   if (!project) return 'You are EvoPilot, a population-genetics research coding agent. Use evidence and tools; state uncertainty clearly.';
   const conversation = await harness?.conversation(input.conversationId, context);
   const latestEntries = conversation ? await conversation.entries({ order: 'descending' }, 16, undefined, context) : undefined;
   const latestUser = latestEntries?.items.find((entry) => UserEntry.is(entry));
   const query = messageText(latestUser?.model?.[0] && 'content' in latestUser.model[0] ? latestUser.model[0].content : '');
   const skillList = await listSkills(project.projectId);
   const memory = query ? await searchMemory(options.services.workspace(project.projectId), query) : [];
   const researchState = options.researchState?.(project.projectId) ?? {};
   const activeJobs = (options.listJobs?.(project.projectId) ?? []).filter((job) => job.status === 'pending' || job.status === 'running');
   const artifacts = options.services.listArtifacts(project.projectId);
   const memoryLines = memory.slice(0, 12).map((item) => `- ${item.path}: ${item.line}`).join('\n');
   const skillLines = skillList.slice(0, 80).map((item) => `- ${item.name}: ${item.description}`).join('\n');
   return [
    'You are EvoPilot, a population-genetics research coding agent. Use the available tools and code to investigate open-ended tasks.',
    `Current task: ${query || '(see the latest conversation input)'}`,
    `Project workspace: ${options.services.workspace(project.projectId)}`,
    `Project ID: ${project.projectId}; session ID: ${project.sessionId}`,
    `Persisted research state:\n${boundedContextJson(researchState, 4_000)}`,
    `Active scientific jobs:\n${boundedContextJson(activeJobs.map((job) => ({ id: job.id, status: job.status, command: job.spec.command, createdAt: job.createdAt })), 3_000)}`,
    `Recorded artifacts:\n${boundedContextJson(artifacts.slice(0, 20).map(({ id, name, path, sha256, validation, jobId }) => ({ id, name, path, sha256, validation, jobId })), 3_000)}`,
    `Available skills (load instructions with read_skill):\n${skillLines || '(none found)'}`,
    `Relevant project memory (search results, not verified scientific facts):\n${memoryLines || '(no matching memory)'}`,
    'Use inspect_dataset and inspect_environment to inspect actual files and software. Query jobs, artifacts, and papers through their tools. Treat a successful process exit and scientific support as separate claims.',
   ].join('\n\n');
  }),],
 });

 const skillsExtension = defineExtension({ name: 'evopilot-skills', tools: [listSkillsTool, readSkillTool, readSkillResourceTool] });
 const memoryExtension = defineExtension({ name: 'evopilot-memory', tools: [searchMemoryTool, saveMemoryTool] });
 const scientificExtension = defineExtension({ name: 'evopilot-scientific', tools: [inspectDatasetTool, inspectEnvironmentTool, listArtifactsTool, inspectArtifactTool, validateResultTool] });
 const executionExtension = defineExtension({ name: 'evopilot-execution', tools: [submitJobTool, waitJobTool, getJobTool, cancelJobTool, getJobLogsTool] });
 const literatureExtension = defineExtension({ name: 'evopilot-literature', tools: [searchPapersTool, readPaperTool] });
 const codingExtension = allowHostExecution ? createCodingTools() : undefined;

 async function projectFor(conversationId: ConversationId, context: Context): Promise<string> {
  return (await contextFor(conversationId, context)).projectId;
 }

 async function contextFor(conversationId: ConversationId, context: Context) {
  const key = String(conversationId);
  const cached = conversations.get(key);
  if (cached) return cached;
  const conversation = await harness!.conversation(conversationId, context);
  if (!conversation) throw new Error(`Pi conversation was not found: ${key}`);
  const agent = await conversation.agent(context);
  const project = projectsByWorkspace.get(resolve(agent.cwd ?? ''));
  if (!project) throw new Error(`No project is registered for Pi conversation ${key}.`);
  conversations.set(key, project);
  return project;
 }

 function publishAssistantEntry(projectId: string, sessionId: string | undefined, conversationId: string, entry: EntryRecord) {
  if (!AssistantEntry.is(entry)) return;
  const modelMessage = Array.isArray(entry.model) ? entry.model[0] : undefined;
  const content = messageText(modelMessage && typeof modelMessage === 'object' && 'content' in modelMessage ? modelMessage.content : '');
  if (!content.trim()) return;
  const nativeEntryId = String(entry.id);
  const key = `${conversationId}:${nativeEntryId}`;
  if (emittedAssistantEntries.has(key)) return;
  const event = { type: 'chat.message', data: { role: 'assistant', content, conversationId, nativeEntryId } };
  options.services.emit(projectId, sessionId, event.type, event.data);
  emittedAssistantEntries.add(key);
  for (const listener of conversationListeners.get(conversationId) ?? []) listener(event);
 }

 async function watchConversation(conversation: Conversation, projectId: string, sessionId: string) {
  const conversationId = String(conversation.id);
  let setup = conversationWatchSetup.get(conversationId);
  if (!setup) {
   setup = (async () => {
    const watch = await conversation.watch(CONTEXT);
    const publish = (view: ConversationView) => {
     const latestEntryId = view.entries.at(-1)?.id;
     const event = {
      type: 'agent.update',
      data: { ...view, ...(latestEntryId !== undefined ? { nativeEntryId: String(latestEntryId) } : {}) },
     };
     options.services.emit(projectId, sessionId, event.type, event.data);
     for (const listener of conversationListeners.get(conversationId) ?? []) listener(event);
     for (const entry of view.entries) publishAssistantEntry(projectId, sessionId, conversationId, entry);
    };
    publish(watch.value);
    watch.start(async (call) => {
     if (call.kind === 'failed') throw call.error;
     publish(call.value);
    });
    return async () => { await watch.stop(); };
   })();
   conversationWatchSetup.set(conversationId, setup);
  }
  await setup;
 }

 async function listSkills(projectId: string): Promise<SkillSummary[]> {
  const workspace = options.services.workspace(projectId);
  const [global, project] = await Promise.all([discoverSkills(workspace, skillsRoot), discoverSkills(workspace)]);
  const byName = new Map(global.map((skill) => [skill.name, skill]));
  for (const skill of project) byName.set(skill.name, skill);
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
 }

 async function readSkillForProject(projectId: string, name: string) {
  const workspace = options.services.workspace(projectId);
  const projectSkill = (await discoverSkills(workspace)).find((skill) => skill.name === name);
  return projectSkill ? readSkill(workspace, name) : readSkill(workspace, name, skillsRoot);
 }

 async function readSkillResourceForProject(projectId: string, name: string, path: string) {
  const workspace = options.services.workspace(projectId);
  const projectSkill = (await discoverSkills(workspace)).find((skill) => skill.name === name);
  return projectSkill ? readSkillResource(workspace, name, path) : readSkillResource(workspace, name, path, skillsRoot);
 }

 const toolExtension = defineExtension({
  name: 'evopilot-subagent',
  tools: [defineTool({
   name: 'subagent', description: 'Delegate a self-contained literature, analysis, or review task to an isolated Pi child conversation.',
   parameters: obj({ profile: oneOf(['literature', 'analysis', 'reviewer'] as const), task: str() }), replay: 'safe',
   execute: async ({ profile, task }, api, context) => {
    const childId = await api.commit(async (tx) => {
     const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
     if (existing) return existing.id;
     const child = await tx.createConversation({ ownership: { kind: 'task', taskId: api.taskId } });
     const extensions = profile === 'literature'
      ? [contextExtension, skillsExtension, memoryExtension, literatureExtension]
      : profile === 'reviewer'
       ? [contextExtension, skillsExtension, memoryExtension, scientificExtension, literatureExtension]
       : [contextExtension, skillsExtension, memoryExtension, scientificExtension, executionExtension, ...(codingExtension ? [codingExtension] : [])];
     await configure(tx, child.id, {
      extensions,
      instructions: `${profileInstructions[profile]}\nThis is an isolated child conversation. Return concise findings, evidence, artifact references, and uncertainty.`,
      ...(profile === 'reviewer' ? { tools: { remove: [saveMemoryTool] } } : {}),
     });
     return child.id;
    }, context);
    const parent = await contextFor(api.conversationId, context);
    conversations.set(String(childId), parent);
    await api.details({ conversationId: childId, profile }, context);
    const child = await harness!.conversation(childId as ConversationId, context);
    if (!child) throw new Error(`Pi child conversation was not found: ${childId}`);
    const submission = await child.submit({ type: 'input', content: task, requestId: `subagent:${api.taskId}` }, context);
    const settled = await submission.wait(context);
    if (settled.status !== 'done' || !('answer' in settled) || !settled.answer) {
     return { ...textResult(`Child task ended without an answer (${settled.status}).`), isError: true };
    }
    const assistant = await childEntry(String(childId), settled.answer, context);
    return textResult({ profile, conversationId: String(childId), answer: messageText(assistant!.model?.[0] && 'content' in assistant!.model[0] ? assistant!.model[0].content : ''), status: settled.status });
   },
  })],
 });

 const extensions = [contextExtension, skillsExtension, memoryExtension, scientificExtension, executionExtension, literatureExtension, toolExtension, ...(codingExtension ? [codingExtension] : [])];
 for (const extension of extensions) registry.install(extension);

 async function childEntry(conversationId: string, entryId: EntryId, context: Context) {
  const conversation = await harness!.conversation(piConversationId(conversationId), context);
  if (!conversation) throw new Error(`Pi child conversation was not found: ${conversationId}`);
  return conversation.commit((tx) => tx.entry(AssistantEntry, entryId), context);
 }

 function baseToolsForExtensions() {
  return extensions;
 }

 async function open(): Promise<NonNullable<typeof harness>> {
  if (harness) return harness;
  if (openingHarness) return openingHarness;
  openingHarness = (async () => {
   for (const session of options.sessions ?? []) {
    projectsByWorkspace.set(resolve(options.services.workspace(session.projectId)), session);
    conversations.set(session.conversationId, session);
   }
   await mkdir(options.dataDir, { recursive: true });
   const storage = await openNodeSqliteStorage(join(options.dataDir, 'agent.sqlite'));
   const current = await Harness.open(storage, {
    models,
    registry,
    env: ({ cwd }) => allowHostExecution ? new NodeExecutionEnv({ cwd: cwd ?? process.cwd() }) : undefined,
   }, CONTEXT);
   harness = current;
   for (const session of options.sessions ?? []) {
    const conversation = await current.conversation(piConversationId(session.conversationId), CONTEXT);
    if (!conversation) throw new Error(`Pi conversation was not found: ${session.conversationId}`);
    await watchConversation(conversation, session.projectId, session.sessionId);
   }
   current.resume();
   return current;
  })();
  try {
   return await openingHarness;
  } finally {
   openingHarness = undefined;
  }
 }

 async function readyStatus(): Promise<AgentReadiness> {
  if (!model) return { ready: false, message: 'Configure a Pi AI provider and model before starting an agent turn.', hostExecutionEnabled: allowHostExecution };
  if (!models.getProvider(model.provider)) return { ready: false, provider: model.provider, model: model.modelId, message: `Pi AI provider "${model.provider}" is not registered.`, hostExecutionEnabled: allowHostExecution };
  if (!models.getModel(model.provider, model.modelId)) return { ready: false, provider: model.provider, model: model.modelId, message: `Pi AI model "${model.provider}/${model.modelId}" is not available.`, hostExecutionEnabled: allowHostExecution };
  if (!(await models.getAuth(model.provider))) return { ready: false, provider: model.provider, model: model.modelId, message: `Configure credentials for Pi AI provider "${model.provider}" before starting an agent turn.`, hostExecutionEnabled: allowHostExecution };
  return { ready: true, provider: model.provider, model: model.modelId, hostExecutionEnabled: allowHostExecution };
 }

 async function getConversation(conversationId: string, projectId: string, sessionId: string) {
  const current = await open();
  const conversation = await current.conversation(piConversationId(conversationId), CONTEXT);
  if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
  const workspace = options.services.workspace(projectId);
  projectsByWorkspace.set(resolve(workspace), { projectId, sessionId });
  conversations.set(conversationId, { projectId, sessionId });
  await conversation.configure({
   ...(model ? { model } : {}),
   extensions: baseToolsForExtensions(),
   cwd: workspace,
  }, CONTEXT);
  await watchConversation(conversation, projectId, sessionId);
  return conversation;
 }

 return {
  status: readyStatus,
  async start() { await open(); },
  async openSession({ projectId, sessionId, conversationId }) {
   const current = await open();
   const workspace = options.services.workspace(projectId);
   projectsByWorkspace.set(resolve(workspace), { projectId, sessionId });
   const agent = {
    ...(model ? { model } : {}),
    extensions: baseToolsForExtensions(),
    cwd: workspace,
   };
   if (conversationId) {
    const conversation = await current.conversation(piConversationId(conversationId), CONTEXT);
    if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
    await conversation.configure(agent, CONTEXT);
    conversations.set(conversationId, { projectId, sessionId });
    await watchConversation(conversation, projectId, sessionId);
    return String(conversation.id);
   }
   const conversation = await current.createConversation({ ownership: { kind: 'ownerless' }, agent }, CONTEXT);
   conversations.set(String(conversation.id), { projectId, sessionId });
   await watchConversation(conversation, projectId, sessionId);
   return String(conversation.id);
  },
  async runAgent({ projectId, sessionId, conversationId, prompt, requestId: requestedId, onEvent }) {
   const readiness = await readyStatus();
   if (!readiness.ready) throw new Error(readiness.message);
   const conversation = await getConversation(conversationId, projectId, sessionId);
   const requestId = requestedId ?? randomUUID();
   const listener = onEvent ? (event: RuntimeEvent) => onEvent(event) : undefined;
   if (listener) {
    const listeners = conversationListeners.get(conversationId) ?? new Set<(event: RuntimeEvent) => void>();
    listeners.add(listener);
    conversationListeners.set(conversationId, listeners);
   }
   try {
    const submission = await conversation.submit({ type: 'input', content: prompt, requestId }, CONTEXT);
    const settled = await submission.wait(CONTEXT);
    if (settled.status !== 'done' || !('answer' in settled) || !settled.answer) {
     throw new Error(`Pi Durable submission ended without an answer (${settled.status}${'reason' in settled ? `: ${settled.reason}` : ''}).`);
    }
    const answer = await conversation.commit((tx) => tx.entry(AssistantEntry, settled.answer), CONTEXT);
    const content = messageText(answer!.model?.[0] && 'content' in answer!.model[0] ? answer!.model[0].content : '');
    publishAssistantEntry(projectId, sessionId, conversationId, answer!);
    return { requestId, answer: content };
   } finally {
    if (listener) conversationListeners.get(conversationId)?.delete(listener);
   }
  },
  async contextControl({ conversationId, action }) {
   const conversation = await (await open()).conversation(piConversationId(conversationId), CONTEXT);
   if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
   if (action === 'compact') await conversation.compact(undefined, CONTEXT);
   else await conversation.reset(undefined, CONTEXT);
  },
  async signalJobComplete(jobId) {
   const current = await open();
   const job = options.services.getJob(jobId);
   if (!terminal(job)) return 0;
   const inspection = await current.inspect(CONTEXT);
   let delivered = 0;
   for (const task of inspection.tasks) {
    if (task.record.kind !== ToolTask.definition.name) continue;
    if (!('checkpoint' in task.record.state)) continue;
    const checkpoint = task.record.state.checkpoint as { phase?: string; arguments?: Record<string, unknown>; checkpoint?: { jobId?: string; attempt?: number } };
    if (checkpoint.arguments?.jobId !== jobId || !['execute', 'parked'].includes(checkpoint.phase ?? '')) continue;
    const attempt = checkpoint.checkpoint?.attempt ?? 0;
    const key = `job:${jobId}:${attempt}`;
    const result = await current.signal(task.record.id, JOB_COMPLETED, key, { jobId }, CONTEXT);
    if (result === 'delivered' || result === 'duplicate') delivered++;
   }
   return delivered;
  },
  async listSkills(projectId) { return listSkills(projectId); },
  async readSkill(projectId, name) { return readSkillForProject(projectId, name); },
  async readSkillResource(projectId, name, path) { return readSkillResourceForProject(projectId, name, path); },
  async readMemory(projectId) { return readMemory(options.services.workspace(projectId)); },
  async saveMemory(projectId, content) { return saveMemory(options.services.workspace(projectId), content); },
  async close() {
   if (openingHarness) await openingHarness;
   const stopWatches = await Promise.all([...conversationWatchSetup.values()]);
   await Promise.all(stopWatches.map((stop) => stop()));
   conversationWatchSetup.clear();
   conversationListeners.clear();
   if (harness) {
    await harness.close(CONTEXT);
    harness = undefined;
   }
  },
 };
}

const profileInstructions = {
 literature: 'Focus on literature search, study design, and method comparison. Cite each claim to a paper record or source location.',
 analysis: 'Focus on independent analysis, reproducible code, data inspection, and debugging. Describe checks performed and uncertainty.',
 reviewer: 'Independently review scientific reasoning, data suitability, and result validation. Identify unsupported claims and limitations.',
} as const;
