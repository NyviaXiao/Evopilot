import { BACKGROUND_CONTEXT, type Context } from '@earendil-works/chord/context';
import type { Models, Message } from '@earendil-works/pi-ai';
import { CompactionTask, defineExtension, defineTool, GenerationTask, hook, section, type Agent, type PromptInput, type Harness, type ConversationId, type Extension, type JsonObject } from '@earendil-works/pi-durable';
import { num, obj, opt, str } from '@earendil-works/pi-schema';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentServices, Job } from '../../contracts/index.ts';
import { estimateMessageTokens, estimateTokens, buildContextProjection, renderContextProjection, ResearchStateDoc, type ContextProjection, type ContextSource, type ContextBudgetInput } from '../context.ts';
import type { ContextPolicy, ConversationBinding, ResourceCatalog } from '../harness-policy.ts';
import type { MemoryStore, SkillSummary } from '../resources.ts';
import { createResourceReader, ResourceAccessError, type ResourcePage } from '../resource-reader.ts';
import { pruneSupersededReadResults, type PrunedToolResult } from '../pruning.ts';

export const RESEARCH_CONTEXT_SECTION = 'evopilot-research-context';
const IDENTITY_SECTION = 'evopilot-identity';
const PROJECT_SECTION = 'evopilot-project';
const RULES_SECTION = 'evopilot-project-rules';
const CONTEXT_RESERVE_DEFAULT = 4_096;
const RESOURCE_PREVIEW_CHARS = 2_000;

const IDENTITY = 'You are EvoPilot, a population-genetics research coding agent. Use evidence and tools; state uncertainty clearly.';
const hotFields = new Set(['objective', 'scientific_constraints', 'confirmed_parameters', 'task_contract', 'progress', 'status']);
const warmFields = new Set(['research_decisions', 'dataset_refs', 'evidence_refs', 'artifact_refs', 'active_job_refs', 'deliverables', 'acceptance', 'remaining_questions']);

export interface ContextProjectionEvent {
  conversationId: ConversationId;
  taskId: string;
  binding: ConversationBinding;
  projection: ContextProjection;
  pruned: PrunedToolResult[];
}

export interface ContextCompactionEvent {
  conversationId: ConversationId;
  taskId: string;
  binding: ConversationBinding;
  reason: 'manual' | 'threshold' | 'overflow';
  firstKept: number;
  missingResourceRefs?: string[];
  sourceEntryIds: string[];
  preservedHotIds: string[];
  resourceRefs: string[];
}

export interface ContextExtensionOptions {
  dataDir: string;
  getHarness: () => Promise<Harness>;
  getBinding: (conversationId: ConversationId, context: Context) => Promise<ConversationBinding>;
  services: AgentServices;
  catalog?: ResourceCatalog;
  models: Models;
  getMemory: (projectId: string) => Promise<MemoryStore>;
  listSkills: (projectId: string) => Promise<SkillSummary[]>;
  readSkill: (projectId: string, name: string) => Promise<{ content: string; path: string }>;
  readSkillResource: (projectId: string, name: string, path: string) => Promise<string>;
  listJobs?: (projectId: string) => Job[];
  researchState?: (projectId: string) => Record<string, unknown>;
  contextReserveTokens?: number;
  onProjection?: (event: ContextProjectionEvent) => void | Promise<void>;
  onCompaction?: (event: ContextCompactionEvent) => void | Promise<void>;
}

interface LoadedContext {
  binding: ConversationBinding;
  projectRules?: string;
  sources: ContextSource[];
  messages: readonly Message[];
  agent: Agent;
}

function messageText(message: Message | undefined): string {
  if (!message || message.role !== 'user') return '';
  if (typeof message.content === 'string') return message.content;
  return message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
}

function currentQuery(messages: readonly Message[], task?: string): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const value = messageText(messages[index]);
    if (value) return value;
  }
  return task ?? '';
}

function relevanceScore(query: string, text: string): number {
  const stopWords = new Set(['a', 'an', 'and', 'are', 'at', 'before', 'by', 'did', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'use', 'used', 'using', 'was', 'we', 'what', 'with', 'please', 'can', 'could', 'would', 'run', 'perform', '进行', '使用', '了', '什么', '在', '中']);
  const shortIdentifiers = new Set(['LD', 'QC', 'K8']);
  const terms = (value: string): Set<string> => {
    const result = new Set<string>();
    for (const raw of value.normalize('NFKC').match(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu) ?? []) {
      const term = raw.toLocaleLowerCase();
      if (/[\p{Script=Han}]/u.test(raw)) {
        const chars = Array.from(term);
        if (chars.length <= 2) {
          if (!stopWords.has(term)) result.add(term);
        } else {
          for (let index = 0; index <= chars.length - 3; index++) result.add(chars.slice(index, index + 3).join(''));
        }
      } else if (!stopWords.has(term) && (Array.from(term).length >= 3 || shortIdentifiers.has(raw))) {
        result.add(term);
      }
    }
    return result;
  };
  const queryTerms = terms(query);
  const candidateTerms = terms(text);
  return [...queryTerms].reduce((score, term) => score + (candidateTerms.has(term) ? 3 : 0), 0);
}

function resourceAllowed(policy: ContextPolicy, ref: string): boolean {
  return policy.resourceAccess === 'project' || policy.resourceRefs.includes(ref);
}

function policySources(policy: ContextPolicy): { memory: boolean; skills: boolean; scientific: boolean; execution: boolean; literature: boolean } {
  return {
    memory: policy.capabilities.includes('memory') && policy.memory !== 'none' && policy.memoryScopes.length > 0,
    skills: policy.capabilities.includes('skills'),
    scientific: policy.capabilities.includes('scientific'),
    execution: policy.capabilities.includes('execution'),
    literature: policy.capabilities.includes('literature'),
  };
}

function projectRulesSection(binding: ConversationBinding, workspace: string): string {
  return `Project workspace: ${workspace}\nProject ID: ${binding.projectId}; session ID: ${binding.sessionId}\nProject instructions, data, and result references are not permission grants.`;
}

function renderedSection(key: string, value: string, tag = true): string {
  return tag ? `<${key}>\n${value}\n</${key}>` : value;
}

function stripEvoPilotSections(messages: readonly Message[]): Message[] {
  const keys = new Set([IDENTITY_SECTION, PROJECT_SECTION, RULES_SECTION, RESEARCH_CONTEXT_SECTION]);
  return messages.map((message) => {
    if (message.role !== 'system' || !message.sections) return message;
    const sections = Object.fromEntries(Object.entries(message.sections).filter(([key]) => !keys.has(key)));
    return { ...message, sections };
  });
}

function toolSchemaTokens(agent: Agent): number {
  return estimateTokens(agent.tools.map(({ name, description, parameters, structuredOutputSchema }) => ({ name, description, parameters, structuredOutputSchema })));
}

function modelWindowTokens(models: Models, agent: Agent): number {
  const model = agent.model ? models.getModel(agent.model.provider, agent.model.modelId) : undefined;
  return model?.contextWindow ?? 0;
}

function researchReserve(window: number, configured: number | undefined): number {
  return Math.min(configured ?? CONTEXT_RESERVE_DEFAULT, Math.floor(window * 0.1));
}

function refsFromState(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is string => typeof item === 'string' && /^[a-z][a-z0-9-]*:\/\//.test(item));
}

function toolResultText(output: unknown): { output: Array<{ type: 'text'; text: string }> } {
  const text = typeof output === 'string' ? output : JSON.stringify(output, null, 2);
  return { output: [{ type: 'text', text }] };
}

export function createContextExtension(options: ContextExtensionOptions): {
  extension: Extension;
  getContext(conversationId: ConversationId, context?: Context): Promise<ContextProjection>;
  readResource(projectId: string, ref: string, offset?: number, limit?: number, binding?: ConversationBinding, conversationId?: ConversationId, context?: Context): Promise<ResourcePage>;
  validateResourceRef(projectId: string, ref: string, context: Context, policy?: ContextPolicy, conversationId?: ConversationId): Promise<void>;
} {
  const resourceReader = createResourceReader({
    dataDir: options.dataDir,
    getHarness: options.getHarness,
    getBinding: options.getBinding,
    services: options.services,
    catalog: options.catalog,
    listJobs: options.listJobs,
    listSkills: options.listSkills,
    readSkill: options.readSkill,
    readSkillResource: options.readSkillResource,
    getMemory: options.getMemory,
  });

  async function loadContext(conversationId: ConversationId, context: Context, messages?: readonly Message[], agent?: Agent): Promise<LoadedContext> {
    const harness = await options.getHarness();
    const conversation = await harness.conversation(conversationId, context);
    if (!conversation) throw new Error(`Pi conversation was not found: ${conversationId}`);
    const [binding, view, resolvedAgent] = await Promise.all([
      options.getBinding(conversationId, context),
      messages ? Promise.resolve(undefined) : conversation.context(context),
      agent ? Promise.resolve(agent) : conversation.agent(context),
    ]);
    const modelMessages = messages ?? view!.messages;
    const query = currentQuery(modelMessages, binding.task);
    const workspace = options.services.workspace(binding.projectId);
    const files = await readdir(workspace);
    const projectRules = files.includes('AGENTS.md') ? await readFile(join(workspace, 'AGENTS.md'), 'utf8') : undefined;
    const capabilities = policySources(binding.policy);
    const sources: ContextSource[] = [];
    const saved = binding.policy.history === 'fresh' ? undefined : await harness.snapshot(ResearchStateDoc, conversationId, context);
    if (binding.task) sources.push({ id: 'task:delegated', title: 'Explicit task', layer: 'hot', priority: 110, content: binding.task });
    else if (query) sources.push({ id: 'task:current', title: 'Current request', layer: 'hot', priority: 110, content: query });
    else if (saved?.continuity?.task) sources.push({ id: 'task:continuity', title: 'Preserved task objective', layer: 'hot', priority: 110, content: saved.continuity.task });

    for (const ref of binding.policy.resourceRefs) {
      try {
        const page = await resourceReader.readResource(binding.projectId, ref, 0, RESOURCE_PREVIEW_CHARS, binding, conversationId, context);
        sources.push({ id: `resource:${ref}`, title: 'Explicit task resource', layer: 'hot', priority: 105, content: { preview: page.content, ...(page.nextOffset === undefined ? {} : { nextOffset: page.nextOffset }) }, resourceRef: ref });
      } catch(error) {
        if(!(error instanceof ResourceAccessError)||error.statusCode!==404)throw error;
        sources.push({id:`resource:${ref}`,title:'Missing task resource',layer:'hot',priority:105,content:{unavailable:true,reason:'Resource no longer exists; request an updated reference.'},resourceRef:ref});
      }
    }

    if (saved?.continuity) {
      const existingRefs = new Set(sources.flatMap((source) => source.resourceRef ? [source.resourceRef] : []));
      for (const ref of saved.continuity.resourceRefs) {
        if (existingRefs.has(ref) || !resourceAllowed(binding.policy, ref)) continue;
        sources.push({ id: `resource:${ref}`, title: 'Preserved research resource', layer: 'cold', priority: 5, content: { available: true, retrieveWith: 'read_resource' }, resourceRef: ref });
      }
    }

    if (binding.policy.history !== 'fresh') {
      const state = saved?.state ?? (binding.policy.history === 'main' ? (options.researchState?.(binding.projectId) as JsonObject | undefined) : undefined) ?? {};
      for (const [key, value] of Object.entries(state)) {
        const score = relevanceScore(query, `${key} ${JSON.stringify(value)}`);
        const layer = hotFields.has(key) ? 'hot' : warmFields.has(key) ? 'warm' : 'retrieved';
        if (binding.policy.history !== 'main' && layer !== 'hot' && score === 0) continue;
        if (layer !== 'hot' && score === 0) continue;
        const resourceRef = `research-state://${conversationId}/${encodeURIComponent(key)}`;
        sources.push({ id: `research-state:${key}`, title: `Research state: ${key}`, layer, priority: layer === 'hot' ? 100 : layer === 'warm' ? 70 : 25, content: { [key]: value }, resourceRef });
      }
    }

    if (binding.policy.history !== 'fresh') {
      for (const job of (options.listJobs?.(binding.projectId) ?? []).filter((item) => item.status === 'pending' || item.status === 'running')) {
        const ref = `job://${job.id}/log`;
        const explicitGrant = binding.policy.resourceRefs.some((authorized) => authorized === `job://${job.id}` || authorized === ref);
        const associated = job.spec.nativeContext?.conversationId === String(conversationId) ||
          (binding.policy.history === 'main' && job.sessionId === binding.sessionId) || explicitGrant;
        const canRead = binding.policy.resourceAccess === 'project'
          ? capabilities.execution
          : explicitGrant || (job.spec.nativeContext?.conversationId === String(conversationId) && capabilities.execution);
        if (!associated || !canRead) continue;
        const score = relevanceScore(query, `${job.id} ${job.spec.command} ${job.status}`);
        sources.push({ id: `job:${job.id}`, title: `Active job ${job.id}`, layer: 'hot', priority: 95 + score, content: { id: job.id, status: job.status, command: job.spec.command, createdAt: job.createdAt }, resourceRef: ref });
      }
    }

    if (binding.policy.history !== 'fresh') {
      if (capabilities.scientific) {
        for (const artifact of options.services.listArtifacts(binding.projectId)) {
          const ref = `artifact://${artifact.id}`;
          if (binding.policy.resourceAccess === 'explicit' && !resourceAllowed(binding.policy, ref) && !(artifact.jobId && binding.policy.resourceRefs.some((authorized) => authorized === `job://${artifact.jobId}` || authorized === `job://${artifact.jobId}/log`))) continue;
          const score = relevanceScore(query, `${artifact.name} ${artifact.path} ${JSON.stringify(artifact.provenance)}`);
          if (score === 0) continue;
          sources.push({ id: `artifact:${artifact.id}`, title: `Artifact: ${artifact.name}`, layer: 'warm', priority: 65 + score, content: { id: artifact.id, name: artifact.name, path: artifact.path, sha256: artifact.sha256, validation: artifact.validation, jobId: artifact.jobId }, resourceRef: ref });
        }
        for (const dataset of options.catalog?.datasets(binding.projectId) ?? []) {
          const ref = `dataset://${dataset.id}`;
          if (binding.policy.resourceAccess === 'explicit' && !resourceAllowed(binding.policy, ref)) continue;
          const score = relevanceScore(query, `${dataset.name} ${dataset.path} ${dataset.version} ${JSON.stringify(dataset.metadata)}`);
          if (score === 0) continue;
          sources.push({ id: `dataset:${dataset.id}`, title: `Dataset: ${dataset.name}`, layer: 'warm', priority: 75 + score, content: { id: dataset.id, name: dataset.name, path: dataset.path, version: dataset.version, metadata: dataset.metadata }, resourceRef: ref });
        }
      }
      if (capabilities.scientific || capabilities.literature) {
        for (const evidence of options.catalog?.evidence(binding.projectId) ?? []) {
          const ref = `evidence://${evidence.id}`;
          if (binding.policy.resourceAccess === 'explicit' && !resourceAllowed(binding.policy, ref)) continue;
          const score = relevanceScore(query, `${evidence.title} ${evidence.doi ?? ''} ${evidence.abstract ?? ''}`);
          if (score === 0) continue;
          sources.push({ id: `evidence:${evidence.id}`, title: `Evidence: ${evidence.title}`, layer: 'retrieved', priority: 55 + score, content: { id: evidence.id, title: evidence.title, doi: evidence.doi, abstract: evidence.abstract, source: evidence.source }, resourceRef: ref });
        }
      }
    }

    if (binding.policy.history !== 'fresh' && capabilities.skills) {
      for (const skill of await options.listSkills(binding.projectId)) {
        const ref = `skill://${skill.name}`;
        if (skill.disableModelInvocation || (binding.policy.resourceAccess === 'explicit' && !resourceAllowed(binding.policy, ref))) continue;
        const score = relevanceScore(query, `${skill.name} ${skill.description}`);
        if (score === 0) continue;
        sources.push({ id: `skill:${skill.name}`, title: `Skill: ${skill.name}`, layer: 'retrieved', priority: 20 + score, content: { name: skill.name, description: skill.description }, resourceRef: ref });
      }
    }

    if (capabilities.memory && query) {
      const memory = await (await options.getMemory(binding.projectId)).search(query, { limit: 12, scopes: binding.policy.memoryScopes });
      for (const hit of memory) {
        const ref = `memory://project/${encodeURIComponent(hit.path)}#L${hit.startLine}`;
        if (binding.policy.resourceAccess === 'explicit' && !resourceAllowed(binding.policy, ref)) continue;
        sources.push({ id: `memory:${hit.path}:${hit.startLine}`, title: `Relevant memory: ${hit.path}:${hit.startLine}-${hit.endLine}`, layer: 'retrieved', priority: 40 + hit.score, content: { text: hit.text, source: hit.source, mode: hit.mode }, resourceRef: ref });
      }
    }
    return { binding, projectRules, sources, messages: modelMessages, agent: resolvedAgent };
  }

  function buildProjection(data: LoadedContext): ContextProjection {
    const window = modelWindowTokens(options.models, data.agent);
    const stableSections = [
      renderedSection(IDENTITY_SECTION, IDENTITY, false),
      renderedSection(PROJECT_SECTION, projectRulesSection(data.binding, options.services.workspace(data.binding.projectId))),
      ...(data.projectRules === undefined ? [] : [renderedSection(RULES_SECTION, data.projectRules)]),
    ];
    const extensionKeys = new Set([IDENTITY_SECTION, PROJECT_SECTION, RULES_SECTION, RESEARCH_CONTEXT_SECTION]);
    const baseMessages = data.messages.map((message) => {
      if (message.role !== 'system' || !message.sections) return message;
      return { ...message, sections: Object.fromEntries(Object.entries(message.sections).filter(([key]) => !extensionKeys.has(key))) };
    });
    const budget: ContextBudgetInput = {
      modelWindowTokens: window,
      messageTokens: estimateMessageTokens(stripEvoPilotSections(baseMessages)),
      toolTokens: toolSchemaTokens(data.agent),
      baseTokens: estimateTokens(stableSections),
      reserveTokens: researchReserve(window, options.contextReserveTokens),
    };
    return buildContextProjection(data.sources, budget);
  }

  async function getContext(conversationId: ConversationId, context: Context = BACKGROUND_CONTEXT): Promise<ContextProjection> {
    return buildProjection(await loadContext(conversationId, context));
  }

  async function renderContextSection(input: PromptInput, context: Context): Promise<string> {
    return renderContextProjection(buildProjection(await loadContext(input.conversationId, context, undefined, input.agent)));
  }

  const readResourceTool = defineTool({
    name: 'read_resource',
    description: 'Read a page of an authorized dataset, evidence, artifact, job, tool result, memory, skill, research state, or project resource reference.',
    parameters: obj({ ref: str(), offset: opt(num()), limit: opt(num()) }),
    replay: 'safe',
    execute: async ({ ref, offset, limit }, api, context) => {
      const binding = await options.getBinding(api.conversationId, context);
      return toolResultText(await resourceReader.readResource(binding.projectId, ref, offset, limit, binding, api.conversationId, context));
    },
  });

  const extension = defineExtension({
    name: 'evopilot-research-context',
    namespace: { name: 'resources', description: 'Read authorized project research resources by stable reference.' },
    tools: [readResourceTool],
    sections: [
      section(IDENTITY_SECTION, () => IDENTITY, { tag: false }),
      section(PROJECT_SECTION, async (input, context) => {
        const binding = await options.getBinding(input.conversationId, context);
        return projectRulesSection(binding, options.services.workspace(binding.projectId));
      }),
      section(RULES_SECTION, async (input, context) => {
        const binding = await options.getBinding(input.conversationId, context);
        const workspace = options.services.workspace(binding.projectId);
        const files = await readdir(workspace);
        return files.includes('AGENTS.md') ? await readFile(join(workspace, 'AGENTS.md'), 'utf8') : undefined;
      }),
      section(RESEARCH_CONTEXT_SECTION, renderContextSection, { tag: false }),
    ],
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (request, api, context) => {
          const conversation = await (await options.getHarness()).conversation(api.conversationId, context);
          if (!conversation) throw new Error(`Pi conversation was not found: ${api.conversationId}`);
          const agent = await conversation.agent(context);
          const projectedMessages = await pruneSupersededReadResults(request.messages, { dataDir: options.dataDir, conversationId: String(api.conversationId) });
          const data = await loadContext(api.conversationId, context, projectedMessages.messages, agent);
          const projection = buildProjection(data);
          const section = renderContextProjection(projection);
          let replaced = false;
          const messages = projectedMessages.messages.map((message) => {
            if (message.role !== 'system' || !message.sections || !Object.hasOwn(message.sections, RESEARCH_CONTEXT_SECTION)) return message;
            replaced = true;
            return { ...message, sections: { ...message.sections, [RESEARCH_CONTEXT_SECTION]: section } };
          });
          if (!replaced) throw new Error(`Pi request did not contain the ${RESEARCH_CONTEXT_SECTION} prompt section.`);
          await options.onProjection?.({ conversationId: api.conversationId, taskId:String(api.taskId), binding: data.binding, projection, pruned: projectedMessages.pruned });
          return { messages };
        },
      }),
      hook(CompactionTask, {
        beforeCompact: async (compaction, api, context) => {
          const harness = await options.getHarness();
          const binding = await options.getBinding(api.conversationId, context);
          const conversation = await harness.conversation(api.conversationId, context);
          if (!conversation) throw new Error(`Pi conversation was not found: ${api.conversationId}`);
          const activeContext = await conversation.context(context);
          const saved = binding.policy.history === 'fresh' ? undefined : await harness.snapshot(ResearchStateDoc, api.conversationId, context);
          const state = saved?.state ?? {};
          const stateHot = Object.keys(state).filter((key) => hotFields.has(key));
          const refs = new Set(binding.policy.resourceRefs);
          for (const key of ['dataset_refs', 'evidence_refs', 'artifact_refs', 'active_job_refs']) {
            for (const ref of refsFromState(state[key])) if (resourceAllowed(binding.policy, ref)) refs.add(ref);
          }
          for (const ref of saved?.continuity?.resourceRefs ?? []) if (resourceAllowed(binding.policy, ref)) refs.add(ref);
          const sourceEntryIds = compaction.entries.map((entry) => String(entry.id));
          const resourceRefs:string[]=[];
          const missingResourceRefs:string[]=[];
          for(const ref of refs){
            try{await resourceReader.validateResourceRef(binding.projectId,ref,context,binding.policy,api.conversationId);resourceRefs.push(ref);}
            catch(error){if(!(error instanceof ResourceAccessError)||error.statusCode!==404)throw error;missingResourceRefs.push(ref);}
          }
          const currentTask = currentQuery(activeContext.messages, binding.task);
          const task = binding.task ?? (currentTask || (typeof state.objective === 'string' ? state.objective : saved?.continuity?.task));
          const continuity = {
            ...(task ? { task } : {}),
            hotKeys: [...new Set([...(saved?.continuity?.hotKeys ?? []), ...stateHot])],
            resourceRefs,
            sourceEntryIds,
            compactedAt: Date.now(),
          };
          if (continuity.task || continuity.hotKeys.length || continuity.resourceRefs.length) {
            await harness.commit(async (tx) => {
              const document = await tx.doc(ResearchStateDoc, api.conversationId);
              document.continuity = continuity;
              document.updatedAt = Date.now();
            }, context);
          }
          await options.onCompaction?.({
            conversationId: api.conversationId,
            taskId:String(api.taskId),
            binding,
            reason: compaction.reason,
            missingResourceRefs,
            firstKept: compaction.firstKept,
            sourceEntryIds,
            preservedHotIds: [...(binding.task ? ['task:delegated'] : task ? ['task:continuity'] : []), ...continuity.hotKeys.map((key) => `research-state:${key}`)],
            resourceRefs,
          });
          return undefined;
        },
      }),
    ],
  });

  return {
    extension,
    getContext,
    readResource: resourceReader.readResource,
    validateResourceRef: resourceReader.validateResourceRef,
  };
}
