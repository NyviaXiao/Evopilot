import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context';
import { CodemodeSandbox } from '@earendil-works/pi-codemode';
import { Harness, AssistantEntry, ToolTask, createRegistry, defineExtension, defineTool } from '@earendil-works/pi-durable';
import { createCodemodeExtension } from '@earendil-works/pi-durable/codemode';
import { createToolSearchExtension as createNativeToolSearchExtension } from '@earendil-works/pi-durable/tool-search';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { createCodingTools } from '@earendil-works/pi-durable/tools';
import { createModels, type Models, type MutableModels, type Provider } from '@earendil-works/pi-ai';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { arr, map, num, obj, oneOf, opt, str, unknown } from '@earendil-works/pi-schema';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import type { AgentServices, ApprovalRequest, Artifact, ExecutionSpec, Job } from '../contracts/index.ts';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import type { ExecutionEnv } from '@earendil-works/pi-durable/env';
import { createPolicyExtension } from './extensions/policy.ts';
import { createToolOutputExtension } from './extensions/tool-output.ts';
import { createContextExtension } from './extensions/context.ts';
import { createMemoryExtension } from './extensions/memory.ts';
import {createTraceService,type UnifiedTrace,type TraceSubmission} from './trace.ts';
import { createSubagentService } from './extensions/subagent.ts';
import { JOB_COMPLETED, APPROVAL_RESOLVED } from './signals.ts';
import type { ExecutionMode } from '../execution/environment.ts';
import { PythonReplManager } from './python-repl.ts';
import { resolveWorkspacePath } from '../scientific/workspace.ts';
import { MAIN_CONTEXT_POLICY, type ConversationBinding, type ResourceCatalog } from './harness-policy.ts';
import { SessionBindingDoc, readSessionBinding, writeSessionBinding } from './session-binding.ts';
import type { LiveState, Conversation, ConversationId, Cursor, EntryRecord, ModelRef, ConversationView, JsonObject } from '@earendil-works/pi-durable';
import { discoverSkills, openMemoryStore, readMemory, readSkill, readSkillResource, saveMemory, type MemoryStore, type MemoryStoreOptions, type SkillSummary } from './resources.ts';
import { ResearchStateDoc, writeResearchState, type ContextProjection } from './context.ts';
import { DEFAULT_SUBAGENT_PROFILES, type SubagentContextMode, type SubagentMode, type SubagentProfile, type SubagentRecord } from './subagents.ts';
import { readToolOutput } from './tool-results.ts';

const CONTEXT = BACKGROUND_CONTEXT;
const DEFAULT_SKILLS_ROOT = fileURLToPath(new URL('../skills/', import.meta.url));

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
 pythonReplMode?: ExecutionMode;
 pythonInterpreter?: string;
 contextReserveTokens?: number;
 maxConcurrentSubagents?: number;
 memoryOptions?: MemoryStoreOptions;
 resourceCatalog?: ResourceCatalog;
 registerArtifact?: (projectId:string,path:string,job?:Job,nativeContext?:ExecutionSpec['nativeContext'])=>Promise<Artifact>;
 subagentProfiles?: readonly SubagentProfile[];
 approvals?: {
  createApprovalRequest(input: { projectId: string; sessionId?: string; operation: ExecutionSpec; reason: string; requestKey: string }): Promise<ApprovalRequest>;
  getApprovalRequest(id: string): ApprovalRequest | undefined;
 };
 executionEnv?: (cwd: string) => ExecutionEnv | undefined;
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
 trace(conversationId:string,submissions?:TraceSubmission[]):Promise<UnifiedTrace>;
 status(): Promise<AgentReadiness>;
 start(): Promise<void>;
 openSession(input: { projectId: string; sessionId: string; conversationId?: string }): Promise<string>;
 runAgent(input: { projectId: string; sessionId: string; conversationId: string; prompt: string; requestId?: string; onEvent?: (event: RuntimeEvent) => void }): Promise<{ requestId: string; answer: string }>;
 contextControl(input: { conversationId: string; action: 'compact' | 'reset' }): Promise<void>;
 getResearchState(conversationId: string): Promise<JsonObject>;
 updateResearchState(conversationId: string, state: JsonObject): Promise<void>;
 getContext(conversationId: string): Promise<ContextProjection>;
 history(conversationId: string, options?: { cursor?: Cursor; limit?: number }): Promise<{ items: EntryRecord[]; nextCursor?: Cursor }>;
 listSubagents(conversationId: string): Promise<SubagentRecord[]>;
 delegateSubagent(input: { conversationId: string; profile: string; task: string; mode?: SubagentMode; contextMode?: SubagentContextMode; requestId?: string; contextRefs?: string[] }): Promise<SubagentRecord>;
 getSubagent(conversationId:string,childConversationId:string):Promise<SubagentRecord>;
 waitSubagents(conversationId:string,childConversationIds:readonly string[]):Promise<SubagentRecord[]>;
 cancelSubagent(conversationId:string,childConversationId:string):Promise<SubagentRecord>;
 collectSubagent(conversationId:string,childConversationId:string):Promise<SubagentRecord>;
 getProfiles(): SubagentProfile[];
 readResource(projectId: string, ref: string, offset?: number, limit?: number): Promise<{ ref: string; offset: number; nextOffset?: number; eof: boolean; content: string }>;
 signalApprovalResolved(approvalId: string): Promise<number>;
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
 return { output: [{ type: 'text' as const, text }] };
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
 const subagentProfiles = options.subagentProfiles ?? DEFAULT_SUBAGENT_PROFILES;
 const maxConcurrentSubagents = options.maxConcurrentSubagents ?? 3;
 const pythonRepl = new PythonReplManager(options.pythonInterpreter ?? process.env.EVOPILOT_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'));
 const codemodeSandbox = new CodemodeSandbox();
 const codemodeExtension = createCodemodeExtension({ sandbox: codemodeSandbox });
 const toolSearchExtension = createNativeToolSearchExtension();
 const registry = createRegistry();
 const conversationListeners = new Map<string, Set<(event: RuntimeEvent) => void>>();
 const conversationWatchSetup = new Map<string, Promise<() => Promise<unknown>>>();
 const emittedAssistantEntries = new Set<string>();
 const memoryStores = new Map<string, Promise<MemoryStore>>();
 let harness: Awaited<ReturnType<typeof Harness.open>> | undefined;
 let openingHarness: Promise<NonNullable<typeof harness>> | undefined;

 async function memoryStore(projectId: string): Promise<MemoryStore> {
  let opening = memoryStores.get(projectId);
  if (!opening) {
    opening = openMemoryStore(options.services.workspace(projectId), options.memoryOptions);
   memoryStores.set(projectId, opening);
  }
  return opening;
 }

 const inspectDatasetTool = defineTool({
  name: 'inspect_dataset', description: 'Inspect a dataset file and report its actual format and metadata.',
 parameters: obj({ path: str() }), replay: 'safe', deferred: true,
  execute: async ({ path }, api, context) => textResult(await options.services.inspectDataset(await projectFor(api.conversationId, context), path)),
 });
 const inspectEnvironmentTool = defineTool({
  name: 'inspect_environment', description: 'Inspect the available Node, Python, R, and scientific software environment.',
 parameters: obj({}), replay: 'safe', deferred: true,
  execute: async (_args, _api, _context) => textResult(await options.services.inspectEnvironment()),
 });
 const submitJobTool = defineTool({
  name: 'submit_job', description: 'Submit an idempotent scientific job to the execution service and return its job ID.',
  parameters: obj({
   command: str(), args: arr(str()), cpus: num(), idempotencyKey: opt(str()), cwd: opt(str()), memoryMb: opt(num()),
   outputs: opt(arr(str())), inputs: opt(arr(str())), parameters: opt(map(unknown())), approvalId: opt(str()),
  }), replay: 'safe', deferred: true,
  execute: async (args, api, context) => {
   const { projectId, sessionId } = await contextFor(api.conversationId, context);
   const idempotencyKey = await api.memo('evopilot.execution.idempotency-key', args.idempotencyKey ?? randomUUID(), context);
   const spec: ExecutionSpec = {
    projectId, sessionId, command: args.command, args: args.args, cpus: args.cpus,
    nativeContext: { conversationId: String(api.conversationId), toolTaskId: String(api.taskId) },
    idempotencyKey,
    cwd: args.cwd ?? options.services.workspace(projectId),
    ...(args.memoryMb !== undefined ? { memoryMb: args.memoryMb } : {}),
    ...(args.outputs !== undefined ? { outputs: args.outputs } : {}),
    ...(args.inputs !== undefined ? { inputs: args.inputs } : {}),
    ...(args.parameters !== undefined ? { parameters: args.parameters } : {}),
    ...(args.approvalId !== undefined ? { approvalId: args.approvalId } : {}),
   };
   const job = await options.services.submitJob(spec);
   const binding=await contextFor(api.conversationId,context);
   if(binding.policy.resourceAccess==='explicit')await (await open()).commit(async tx=>{
    const policy=(await tx.doc(SessionBindingDoc,api.conversationId)).binding!.policy;
    const ref=`job://${job.id}/log`;
    if(!policy.resourceRefs.includes(ref))policy.resourceRefs.push(ref);
   },context);
   await api.details({ jobId: job.id, status: job.status }, context);
   return textResult(jobSummary(job));
  },
 });
 const waitJobTool = defineTool({
  name: 'wait_job', description: 'Wait durably for a scientific job to finish without model polling.',
  parameters: obj({ jobId: str() }), replay: 'safe',
  execute: async ({ jobId }, api, context) => {
   const job = projectJob(await projectFor(api.conversationId,context),jobId);
   if (terminal(job)) return textResult(jobSummary(job));
   const attempt = (api.checkpoint as { attempt?: number } | undefined)?.attempt ?? 0;
   return { kind: 'sleep', signals: [JOB_COMPLETED.key(`job:${jobId}:${attempt}`)], checkpoint: { jobId, attempt } };
  },
 });
 const getJobTool = defineTool({
  name: 'get_job', description: 'Read the current persisted state of a scientific job.',
  parameters: obj({ jobId: str() }), replay: 'safe', deferred: true,
  execute: async ({ jobId },api,context) => textResult(projectJob(await projectFor(api.conversationId,context),jobId)),
 });
 const cancelJobTool = defineTool({
  name: 'cancel_job', description: 'Cancel a scientific job.',
  parameters: obj({ jobId: str(), approvalId: opt(str()) }), deferred: true,
  execute: async ({ jobId, approvalId },api,context) => {projectJob(await projectFor(api.conversationId,context),jobId);return textResult(await options.services.cancelJob(jobId, approvalId));},
 });
 const getJobLogsTool = defineTool({
  name: 'get_job_logs', description: 'Read the retained output from a scientific job.',
  parameters: obj({ jobId: str() }), replay: 'safe', deferred: true,
  execute: async ({ jobId },api,context) => {projectJob(await projectFor(api.conversationId,context),jobId);return textResult(await options.services.getJobLogs(jobId));},
 });
 const listArtifactsTool = defineTool({
  name: 'list_artifacts', description: 'List recorded artifacts for this research project.',
  parameters: obj({}), replay: 'safe', deferred: true,
  execute: async (_args, api, context) => {
   const binding=await contextFor(api.conversationId,context);
   return textResult(options.services.listArtifacts(binding.projectId).filter(item=>binding.policy.resourceAccess==='project'||binding.policy.resourceRefs.includes(`artifact://${item.id}`)||(item.jobId&&binding.policy.resourceRefs.some(ref=>ref===`job://${item.jobId}`||ref===`job://${item.jobId}/log`))));
  },
 });
 const inspectArtifactTool = defineTool({
  name: 'inspect_artifact', description: 'Inspect a recorded artifact and its provenance.',
  parameters: obj({ artifactId: str() }), replay: 'safe', deferred: true,
  execute: async ({ artifactId },api,context) => {projectArtifact(await projectFor(api.conversationId,context),artifactId);return textResult(await options.services.inspectArtifact(artifactId));},
 });
 const validateResultTool = defineTool({
  name: 'validate_result', description: 'Check a result file and report the observed validation level.',
  parameters: obj({ path: str() }), replay: 'safe', deferred: true,
  execute: async ({ path }, api, context) => textResult(await options.services.validateResult(await projectFor(api.conversationId, context), path)),
 });
 const searchPapersTool = defineTool({
  name: 'search_papers', description: 'Search the project literature service for papers relevant to the query.',
  parameters: obj({ query: str() }), replay: 'safe', deferred: true,
  execute: async ({ query }, api, context) => {
   const binding=await contextFor(api.conversationId,context);
   const result=await options.services.searchPapers(binding.projectId,query);
   if(binding.policy.resourceAccess==='explicit'&&Array.isArray(result)){
    const ids=new Set(result.map(item=>(item as {id:string}).id));
    const refs=(options.resourceCatalog?.evidence(binding.projectId)??[]).filter(item=>ids.has(item.id)).map(item=>`evidence://${item.id}`);
    await (await open()).commit(async tx=>{
     const policy=(await tx.doc(SessionBindingDoc,api.conversationId)).binding!.policy;
     for(const ref of refs)if(!policy.resourceRefs.includes(ref))policy.resourceRefs.push(ref);
    },context);
   }
   return textResult(result);
  },
 });
 const readPaperTool = defineTool({
  name: 'read_paper', description: 'Read a paper record or an available open full text.',
  parameters: obj({ id: str(), section: opt(str()), reference_id: opt(str()) }), replay: 'safe', deferred: true,
  execute: async ({ id, section, reference_id }, api, context) => {
   const projectId=await projectFor(api.conversationId,context);
   const record=options.resourceCatalog?.evidence(projectId).find(item=>item.id===id);
   return textResult(await options.services.readPaper(projectId,record?.sourceId??id,section !== undefined || reference_id !== undefined ? { ...(section !== undefined ? { section } : {}), ...(reference_id !== undefined ? { referenceId: reference_id } : {}) } : undefined));
  },
 });
 const listSkillsTool = defineTool({
  name: 'list_skills', description: 'Discover available skills by name, description, and path before loading one.',
  parameters: obj({}), replay: 'safe', deferred: true,
  execute: async (_args, api, context) => textResult(await listSkills(await projectFor(api.conversationId, context))),
 });
 const readSkillTool = defineTool({
  name: 'read_skill', description: 'Load the full instructions for one discovered skill.',
  parameters: obj({ name: str() }), replay: 'safe', deferred: true,
  execute: async ({ name }, api, context) => textResult(await readSkillForProject(await projectFor(api.conversationId, context), name)),
 });
 const readSkillResourceTool = defineTool({
  name: 'read_skill_resource', description: 'Load a referenced file from a discovered skill when its instructions require it.',
  parameters: obj({ name: str(), path: str() }), replay: 'safe', deferred: true,
  execute: async ({ name, path }, api, context) => textResult(await readSkillResourceForProject(await projectFor(api.conversationId, context), name, path)),
 });
 const readToolResultTool = defineTool({
  name: 'read_tool_result', description: 'Read a page of a complete tool result preserved as a resource reference.',
  parameters: obj({ id: str(), offset: opt(num()), length: opt(num()) }), replay: 'safe',
  execute: async ({ id, offset, length }, api) => textResult(await readToolOutput(options.dataDir, String(api.conversationId), id, offset, length)),
 });
 const pythonReplTool = defineTool({
  name: 'python_repl', description: 'Run code in this conversation’s persistent Python namespace. State lasts only while this server process stays alive; each cell is saved as source code, but formal results require an ordered reproducible script.',
  parameters: obj({ action: oneOf(['execute', 'reset', 'close'] as const), code: opt(str()), timeout_ms: opt(num()) }), replay: 'unsafe', deferred: true,
  execute: async ({ action, code, timeout_ms }, api, context) => {
   const mode = options.pythonReplMode ?? 'disabled';
   if (mode !== 'trusted-dedicated' || !allowHostExecution) {
    const detail = mode === 'docker' ? 'The current Docker backend removes its container after each command and has no persistent process API.' : 'Set execution.mode to trusted-dedicated under a trusted OS account to enable it.';
    throw new Error(`Python REPL is unavailable in execution mode "${mode}". ${detail}`);
   }
   if (action !== 'execute') {
    if (code !== undefined || timeout_ms !== undefined) throw new Error(`Python REPL action ${action} does not accept code or timeout_ms.`);
    const changed = action === 'reset' ? await pythonRepl.reset(String(api.conversationId)) : await pythonRepl.close(String(api.conversationId));
    return textResult({ action, status: changed ? 'completed' : 'no active Python session' });
   }
   if (code === undefined) throw new Error('Python REPL execute action requires code.');
   const timeoutMs = timeout_ms ?? 120_000;
   if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 600_000) throw new Error('Python REPL timeout_ms must be an integer from 1000 through 600000.');
   if (!api.env) throw new Error('Python REPL requires the configured trusted-dedicated ExecutionEnv.');
   await contextFor(api.conversationId, context);
   const agent = await api.agent(context);
   const cwd = agent.cwd;
   if (!cwd) throw new Error('Python REPL conversation has no workspace directory.');
   const scriptRelativePath = join('.evopilot', 'python-repl', String(api.conversationId), `${api.taskId}.py`);
   const directoryResult = await api.env.createDir(dirname(scriptRelativePath), { recursive: true }, context);
   if (!directoryResult.ok) throw directoryResult.error;
   const scriptResult = await api.env.writeFile(scriptRelativePath, code, context);
   if (!scriptResult.ok) throw scriptResult.error;
   const result = await pythonRepl.execute(String(api.conversationId), cwd, code, timeoutMs);
   return textResult({ scriptPath: join(cwd, scriptRelativePath), ...result, state: 'In-memory variables are lost when the server restarts.' });
  },
 });
 const traceService=createTraceService({getHarness:open,binding:contextFor,emit:options.services.emit});
 const contextService = createContextExtension({
  getHarness: open, getBinding: contextFor, services: options.services, catalog: options.resourceCatalog, models,
  getMemory: memoryStore, listSkills, readSkill: readSkillForProject, readSkillResource: readSkillResourceForProject,
  listJobs: options.listJobs, researchState:options.researchState, dataDir: options.dataDir, contextReserveTokens: options.contextReserveTokens,
  onProjection:({conversationId,taskId,binding,projection,pruned})=>{
   const {selected, ...budget}=projection;
   options.services.emit(binding.projectId,binding.sessionId,'context.selected',{conversationId:String(conversationId),taskId,...budget,selected:selected.map(({id,title,layer,resourceRef,estimatedTokens})=>({id,title,layer,resourceRef,estimatedTokens}))});
   if(pruned.length)options.services.emit(binding.projectId,binding.sessionId,'context.pruned',{conversationId:String(conversationId),taskId,resources:pruned});
  },
  onCompaction:({conversationId,binding,...event})=>options.services.emit(binding.projectId,binding.sessionId,'context.compacting',{conversationId:String(conversationId),...event}),
 });
 const contextExtension = contextService.extension;
 const memoryExtension = createMemoryExtension({storeForProject:memoryStore,getBinding:contextFor,onEvent:(binding,type,data)=>options.services.emit(binding.projectId,binding.sessionId,type,data)});
 const memoryReadOnlyExtension = createMemoryExtension({storeForProject:memoryStore,getBinding:contextFor,readOnly:true,onEvent:(binding,type,data)=>options.services.emit(binding.projectId,binding.sessionId,type,data)});

 const skillsExtension = defineExtension({ name: 'evopilot-skills', tools: [listSkillsTool, readSkillTool, readSkillResourceTool] });
 const scientificExtension = defineExtension({ name: 'evopilot-scientific', namespace: { name: 'scientific', description: 'Inspect datasets, software, and research results.' }, tools: [inspectDatasetTool, inspectEnvironmentTool, listArtifactsTool, inspectArtifactTool, validateResultTool] });
 const artifactWriteExtension=options.registerArtifact?defineExtension({name:'evopilot-artifact-registration',tools:[defineTool({
  name:'register_artifact',description:'Register an existing workspace result file for viewing and citation. Records file checks and available execution provenance without asserting scientific validity.',
  parameters:obj({path:str()}),replay:'safe',deferred:true,
  execute:async({path},api,context)=>{
   const binding=await contextFor(api.conversationId,context);
   const artifact=await options.registerArtifact!(binding.projectId,path,undefined,{conversationId:String(api.conversationId),toolTaskId:String(api.taskId)});
   if(binding.policy.resourceAccess==='explicit')await (await open()).commit(async tx=>{
    const refs=(await tx.doc(SessionBindingDoc,api.conversationId)).binding!.policy.resourceRefs;
    if(!refs.includes(`artifact://${artifact.id}`))refs.push(`artifact://${artifact.id}`);
   },context);
   options.services.emit(binding.projectId,binding.sessionId,'artifact.registered',{artifactId:artifact.id,conversationId:String(api.conversationId),parentConversationId:binding.parentConversationId});
   return textResult(artifact);
  },
 })]}):undefined;
 const executionExtension = defineExtension({ name: 'evopilot-execution', namespace: { name: 'jobs', description: 'Submit, inspect, wait for, and cancel scientific jobs.' }, tools: [submitJobTool, waitJobTool, getJobTool, cancelJobTool, getJobLogsTool] });
 const literatureExtension = defineExtension({ name: 'evopilot-literature', namespace: { name: 'literature', description: 'Search and read research papers.' }, tools: [searchPapersTool, readPaperTool] });
 const resourceExtension = defineExtension({ name: 'evopilot-tool-resources', namespace: { name: 'resources', description: 'Read complete large tool outputs by reference.' }, tools: [readToolResultTool] });
 const pythonReplExtension = defineExtension({ name: 'evopilot-python-repl', namespace: { name: 'python', description: 'Run stateful exploratory Python in the conversation workspace.' }, tools: [pythonReplTool] });
 const codingExtension = allowHostExecution ? createCodingTools() : undefined;
 const policyExtension = createPolicyExtension({bindingFor:contextFor,workspace:options.services.workspace,projectJob,approvals:options.approvals,authorizeTool:async(call,api,context)=>{
  const binding=await contextFor(api.conversationId,context);
  const policy=binding.policy;
  if(call.name==='register_artifact'&&binding.parentConversationId){
   const conversation=await (await open()).conversation(api.conversationId,context);
   const cwd=(await conversation!.agent(context)).cwd!;
   const path=resolveWorkspacePath(cwd,String(call.arguments.path));
   return {arguments:{...call.arguments,path}};
  }
  if(binding.parentConversationId&&call.name==='submit_job'){
   const conversation=await (await open()).conversation(api.conversationId,context);
   const agent=await conversation!.agent(context);
   const cwd=resolveWorkspacePath(agent.cwd!,typeof call.arguments.cwd==='string'?call.arguments.cwd:agent.cwd!);
   for(const output of (call.arguments.outputs??[]) as string[])resolveWorkspacePath(cwd,output);
   if(policy.resourceAccess==='explicit')for(const input of (call.arguments.inputs??[]) as string[]){
    const path=resolve(cwd,input);
    try{resolveWorkspacePath(agent.cwd!,path);continue;}
    catch(error){if(!(error instanceof Error)||!error.message.startsWith('Path is outside workspace:'))throw error;}
    const dataset=options.resourceCatalog?.datasets(binding.projectId).find(item=>resolve(options.services.workspace(binding.projectId),item.path)===path);
    const artifact=options.services.listArtifacts(binding.projectId).find(item=>resolve(options.services.workspace(binding.projectId),item.path)===path);
    if(dataset)await contextService.validateResourceRef(binding.projectId,`dataset://${dataset.id}`,context,policy);
    else if(artifact)await contextService.validateResourceRef(binding.projectId,`artifact://${artifact.id}`,context,policy);
    else throw new Error('This job input is not authorized for the child conversation.');
   }
   return {arguments:{...call.arguments,cwd}};
  }
  if(policy.resourceAccess!=='explicit')return undefined;
  const args=call.arguments;
  let ref:string|undefined;
  if(['get_job','get_job_logs','wait_job','cancel_job'].includes(call.name))ref=`job://${String(args.jobId)}/log`;
  if(call.name==='inspect_artifact')ref=`artifact://${String(args.artifactId)}`;
  if(call.name==='read_paper'){
   const record=options.resourceCatalog?.evidence(binding.projectId).find(item=>item.id===args.id||item.sourceId===args.id);
   if(!record)throw new Error('This paper is not an authorized evidence record for the child conversation.');
   ref=`evidence://${record.id}`;
  }
  if(ref)await contextService.validateResourceRef(binding.projectId,ref,context,policy);
  if(['inspect_dataset','validate_result'].includes(call.name)){
   const path=resolve(options.services.workspace(binding.projectId),String(args.path));
   const dataset=options.resourceCatalog?.datasets(binding.projectId).find(item=>resolve(options.services.workspace(binding.projectId),item.path)===path);
   const artifact=options.services.listArtifacts(binding.projectId).find(item=>resolve(options.services.workspace(binding.projectId),item.path)===path);
   if(dataset)await contextService.validateResourceRef(binding.projectId,`dataset://${dataset.id}`,context,policy);
   else if(artifact)await contextService.validateResourceRef(binding.projectId,`artifact://${artifact.id}`,context,policy);
   else throw new Error('This file is not an authorized dataset or artifact for the child conversation.');
  }
  return undefined;
 }});
 const toolOutputExtension=createToolOutputExtension(options.dataDir);

 function projectJob(projectId:string,id:string):Job {
  const job=options.services.getJob(id);
  if(job.projectId!==projectId)throw Object.assign(new Error('Job does not belong to the selected project'),{statusCode:403});
  return job;
 }
 function projectArtifact(projectId:string,id:string):void {
  if(!options.services.listArtifacts(projectId).some(item=>item.id===id))throw Object.assign(new Error('Artifact resource does not belong to the selected project'),{statusCode:403});
 }
 async function projectFor(conversationId: ConversationId, context: Context): Promise<string> {
  return (await contextFor(conversationId, context)).projectId;
 }

 async function contextFor(conversationId: ConversationId, context: Context): Promise<ConversationBinding> {
  return readSessionBinding(await open(), conversationId, context);
 }

 async function bindRootConversation(current: Harness, conversationId: ConversationId, projectId: string, sessionId: string) {
  const saved=await current.snapshot(SessionBindingDoc,conversationId,CONTEXT);
  if(saved?.binding){
   if(saved.binding.projectId!==projectId||saved.binding.sessionId!==sessionId)throw new Error(`Conversation ${conversationId} is already bound to another project or session.`);
   return;
  }
  await writeSessionBinding(current,conversationId,{projectId,sessionId,policy:MAIN_CONTEXT_POLICY},CONTEXT);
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
    const binding=await contextFor(conversation.id,CONTEXT);
    const watch = await conversation.watch(CONTEXT);
    let lastPartial="";
    const publish = (view: ConversationView) => {
     const live=view.docs["pi.live"] as unknown as LiveState|undefined;
     const partial=messageText(live?.generation?.message?.content);
     if(!binding.parentConversationId&&partial!==lastPartial){
      lastPartial=partial;
      for(const listener of conversationListeners.get(conversationId)??[])listener({type:"agent.partial",data:{conversationId,content:partial}});
     }
     const latestEntryId = view.entries.at(-1)?.id;
     const event = {
      type: 'agent.update',
      data: {conversationId, entryCount:view.entries.length, ...(latestEntryId !== undefined ? { nativeEntryId: String(latestEntryId) } : {}) },
     };
     options.services.emit(projectId, sessionId, event.type, event.data);
     for (const listener of conversationListeners.get(conversationId) ?? []) listener(event);
     if(!binding.parentConversationId)for (const entry of view.entries) publishAssistantEntry(projectId, sessionId, conversationId, entry);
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

 function extensionsForProfile(profile: SubagentProfile, includeDelegation = false) {
  const selected = [traceService.extension,contextExtension, policyExtension, toolOutputExtension, resourceExtension, toolSearchExtension, codemodeExtension];
  if (profile.capabilities.includes('skills')) selected.push(skillsExtension);
  if (profile.capabilities.includes('memory')) {
   selected.push(profile.readOnly?memoryReadOnlyExtension:memoryExtension);
  }
  if (profile.capabilities.includes('scientific')) selected.push(scientificExtension);
  if (profile.capabilities.includes('scientific')&&!profile.readOnly&&artifactWriteExtension)selected.push(artifactWriteExtension);
  if (profile.capabilities.includes('execution') && !profile.readOnly) selected.push(executionExtension);
  if (profile.capabilities.includes('literature')) selected.push(literatureExtension);
  if (profile.capabilities.includes('coding') && !profile.readOnly) selected.push(pythonReplExtension);
  if (profile.capabilities.includes('coding') && !profile.readOnly && codingExtension) selected.push(codingExtension);
  if (includeDelegation) selected.push(subagentExtension);
  return selected;
 }

 async function getResearchStateForConversation(conversationId: ConversationId, context: Context): Promise<JsonObject> {
  const current = await open();
  const saved = await current.snapshot(ResearchStateDoc, conversationId, context);
  if (saved) return { ...saved.state };
  const binding = await contextFor(conversationId, context);
  return (options.researchState?.(binding.projectId) ?? {}) as JsonObject;
 }

 const subagentService=createSubagentService({
  getHarness:open,context:CONTEXT,profiles:subagentProfiles,maxConcurrent:maxConcurrentSubagents,
  workspace:options.services.workspace,getBinding:contextFor,getResearchState:getResearchStateForConversation,
  watchConversation,validateResourceRef:contextService.validateResourceRef,
  emit:(binding,type,data)=>options.services.emit(binding.projectId,binding.sessionId,type,data),
  makeChildAgent:(profile,binding,requestId)=>({
   ...(model?{model}:{}),
   extensions:extensionsForProfile({...profile,capabilities:binding.policy.capabilities,readOnly:binding.policy.readOnly}),
   cwd:join(options.services.workspace(binding.projectId),'.evopilot','subagents',createHash('sha256').update(`${binding.parentConversationId}:${requestId}`).digest('hex')),
   ...(profile.maxTurns!==undefined?{maxTurns:profile.maxTurns}:{}),
   instructions:`${profile.instructions}\n\nReturn a JSON object matching these field types: ${JSON.stringify(profile.outputFieldTypes)}. Include evidence and uncertainty; resource references must exist and be authorized.\n\nTask: ${binding.task}`,
  }),
 });
 const subagentExtension=subagentService.extension;

 const extensions = [traceService.extension,contextExtension, policyExtension, toolOutputExtension, resourceExtension, toolSearchExtension, codemodeExtension, pythonReplExtension, skillsExtension, memoryExtension, scientificExtension, executionExtension, literatureExtension, subagentExtension, ...(artifactWriteExtension?[artifactWriteExtension]:[]), ...(codingExtension ? [codingExtension] : [])];
 for (const extension of extensions) registry.install(extension);
 registry.install(memoryReadOnlyExtension);

 function baseToolsForExtensions() {
  return extensions;
 }

 async function open(): Promise<NonNullable<typeof harness>> {
  if (harness) return harness;
  if (openingHarness) return openingHarness;
  openingHarness = (async () => {
   await mkdir(options.dataDir, { recursive: true });
   const storage = await openNodeSqliteStorage(join(options.dataDir, 'agent.sqlite'));
   const current = await Harness.open(storage, {
    models,
    registry,
    env: ({ cwd }) => options.executionEnv ? options.executionEnv(cwd ?? process.cwd()) : allowHostExecution ? new NodeExecutionEnv({ cwd: cwd ?? process.cwd() }) : undefined,
   }, CONTEXT);
   harness = current;
   for (const session of options.sessions ?? []) {
    const conversation = await current.conversation(piConversationId(session.conversationId), CONTEXT);
    if (!conversation) throw new Error(`Pi conversation was not found: ${session.conversationId}`);
    await bindRootConversation(current,conversation.id,session.projectId,session.sessionId);
    await conversation.configure({...(model?{model}:{}),extensions:baseToolsForExtensions(),cwd:options.services.workspace(session.projectId)},CONTEXT);
    await watchConversation(conversation, session.projectId, session.sessionId);
    await subagentService.restore(String(conversation.id));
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
  await bindRootConversation(current,conversation.id,projectId,sessionId);
  const workspace = options.services.workspace(projectId);
  await conversation.configure({
   ...(model ? { model } : {}),
   extensions: baseToolsForExtensions(),
   cwd: workspace,
  }, CONTEXT);
  await watchConversation(conversation, projectId, sessionId);
  return conversation;
 }

 return {
  trace:(conversationId,submissions)=>traceService.snapshot(conversationId,submissions),
  status: readyStatus,
  async start() { await open(); },
  async openSession({ projectId, sessionId, conversationId }) {
   const current = await open();
   const workspace = options.services.workspace(projectId);
   const agent = {
    ...(model ? { model } : {}),
    extensions: baseToolsForExtensions(),
    cwd: workspace,
   };
   if (conversationId) {
    const conversation = await current.conversation(piConversationId(conversationId), CONTEXT);
    if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
    await bindRootConversation(current,conversation.id,projectId,sessionId);
    await conversation.configure(agent, CONTEXT);
    await watchConversation(conversation, projectId, sessionId);
    return String(conversation.id);
   }
   const conversation = await current.createConversation({ ownership: { kind: 'ownerless' }, agent }, CONTEXT);
   await bindRootConversation(current,conversation.id,projectId,sessionId);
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
    await traceService.recordSubmission({projectId,sessionId,conversationId,submissionId:String(submission.id),requestId});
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
   if (action === 'compact') {
    await conversation.compact(undefined, CONTEXT);
   }
   else await conversation.reset(undefined, CONTEXT);
  },
  async getResearchState(conversationId) { return getResearchStateForConversation(piConversationId(conversationId), CONTEXT); },
  async updateResearchState(conversationId, state) { await writeResearchState(await open(), piConversationId(conversationId), state, CONTEXT); },
  async getContext(conversationId) { return contextService.getContext(piConversationId(conversationId), CONTEXT); },
  async history(conversationId, options = {}) {
   const limit = options.limit ?? 50;
   if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('History limit must be an integer between 1 and 100.');
   const conversation = await (await open()).conversation(piConversationId(conversationId), CONTEXT);
   if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
   const page = await conversation.entries({ order: 'descending' }, limit, options.cursor, CONTEXT);
   return { items: [...page.items], ...(page.next ? { nextCursor: page.next } : {}) };
  },
  async listSubagents(conversationId) { return subagentService.list(conversationId); },
  async delegateSubagent(input) { return subagentService.launch(input); },
  async getSubagent(conversationId,childConversationId) { return subagentService.get(conversationId,childConversationId); },
  async waitSubagents(conversationId,childConversationIds) { return subagentService.wait(conversationId,childConversationIds); },
  async cancelSubagent(conversationId,childConversationId) { return subagentService.cancel(conversationId,childConversationId); },
  async collectSubagent(conversationId,childConversationId) { return subagentService.collect(conversationId,childConversationId); },
  getProfiles() { return subagentService.getProfiles(); },
  async readResource(projectId, ref, offset, limit) { return contextService.readResource(projectId, ref, offset, limit); },
  async signalApprovalResolved(approvalId) {
   const current = await open();
   const inspection = await current.inspect(CONTEXT);
   let delivered = 0;
   for (const task of inspection.tasks) {
    if (task.record.kind !== ToolTask.definition.name || task.state.kind !== 'sleeping') continue;
    const signal = await current.signal(task.record.id, APPROVAL_RESOLVED, approvalId, { approvalId }, CONTEXT);
    if (signal === 'delivered' || signal === 'duplicate') delivered++;
   }
   return delivered;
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
   await pythonRepl.closeAll();
   if (openingHarness) await openingHarness;
   const stopWatches = await Promise.all([...conversationWatchSetup.values()]);
   await Promise.all(stopWatches.map((stop) => stop()));
   conversationWatchSetup.clear();
   conversationListeners.clear();
   if (harness) {
    await harness.close(CONTEXT);
    harness = undefined;
   }
   await Promise.all([...memoryStores.values()].map(async (store) => (await store).close()));
   memoryStores.clear();
   await codemodeSandbox.close();
  },
 };
}
