import type { Context } from '@earendil-works/chord/context';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import type { Harness, ConversationId } from '@earendil-works/pi-durable';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentServices, Job } from '../contracts/index.ts';
import type { ContextPolicy, ConversationBinding, ResourceCatalog } from './harness-policy.ts';
import { ResearchStateDoc } from './context.ts';
import type { MemoryStore, SkillSummary } from './resources.ts';
import type { MemoryRecord } from './memory.ts';
import { readToolOutput, TOOL_RESULT_PAGE_BYTES } from './tool-results.ts';

export const RESOURCE_PAGE_LIMIT = TOOL_RESULT_PAGE_BYTES;

export interface ResourcePage {
  ref: string;
  offset: number;
  nextOffset?: number;
  eof: boolean;
  content: string;
}

export class ResourceAccessError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 404) {
    super(message);
    this.name = 'ResourceAccessError';
    this.statusCode = statusCode;
  }
}

export interface ResourceReaderDependencies {
  dataDir: string;
  getHarness: () => Promise<Harness>;
  getBinding: (conversationId: ConversationId, context: Context) => Promise<ConversationBinding>;
  services: AgentServices;
  catalog?: ResourceCatalog;
  listJobs?: (projectId: string) => Job[];
  listSkills: (projectId: string) => Promise<SkillSummary[]>;
  readSkill: (projectId: string, name: string) => Promise<{ content: string; path: string }>;
  readSkillResource: (projectId: string, name: string, path: string) => Promise<string>;
  getMemory: (projectId: string) => Promise<MemoryStore>;
  skillsRoot?: string;
}

type ResourceIdentity = {
  kind: 'project' | 'research-state' | 'skill' | 'memory' | 'dataset' | 'evidence' | 'artifact' | 'job' | 'tool-result';
  ref: string;
  ownerConversationId?: ConversationId;
  id?: string;
  path?: string;
  jobId?: string;
};

type ResolvedResource = ResourceIdentity & {
  content?: string;
};

function conversationIdFromUri(value: string): ConversationId {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new ResourceAccessError(`Invalid conversation identity in resource URI: ${value}`, 400);
  return id as ConversationId;
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    if (error instanceof URIError) throw new ResourceAccessError(`Invalid percent encoding in resource reference: ${value}`, 400);
    throw error;
  }
}

async function readResourceOutput(dataDir: string, conversationId: string, id: string, offset: number, limit: number) {
  try {
    return await readToolOutput(dataDir, conversationId, id, offset, limit);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ResourceAccessError(`Tool result ${id} was not found.`, 404);
    throw error;
  }
}

async function readProjectInstructions(workspace: string, ref: string): Promise<string> {
  try {
    return await readFile(join(workspace, 'AGENTS.md'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ResourceAccessError(`${ref} was not found.`, 404);
    throw error;
  }
}

async function readSkillText(read: () => Promise<string>, ref: string): Promise<string> {
  try {
    return await read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ResourceAccessError(`Skill resource ${ref} was not found.`, 404);
    throw error;
  }
}

function validateRange(offset: number, limit: number): void {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > RESOURCE_PAGE_LIMIT) {
    throw new ResourceAccessError(`Resource reads require a non-negative offset and a limit between 1 and ${RESOURCE_PAGE_LIMIT}.`, 400);
  }
}

function resourcePage(ref: string, content: string, offset: number, limit: number): ResourcePage {
  validateRange(offset, limit);
  const characters = Array.from(content);
  const end = Math.min(characters.length, offset + limit);
  return { ref, offset, ...(end < characters.length ? { nextOffset: end } : {}), eof: end >= characters.length, content: characters.slice(offset, end).join('') };
}

function capabilityFor(kind: ResourceIdentity['kind']): ContextPolicy['capabilities'][number] | undefined {
  if (kind === 'skill') return 'skills';
  if (kind === 'memory') return 'memory';
  if (kind === 'dataset' || kind === 'artifact') return 'scientific';
  if (kind === 'evidence') return undefined;
  return undefined;
}

function resourceRefAllowed(ref: string, policy?: ContextPolicy, resource?: ResourceIdentity, conversationId?: ConversationId): boolean {
  return !policy || policy.resourceAccess === 'project' || policy.resourceRefs.includes(ref) ||
    (resource?.kind === 'tool-result' && resource.ownerConversationId === conversationId);
}

function assertPolicy(resource: ResourceIdentity, policy?: ContextPolicy, conversationId?: ConversationId): void {
  const requiresExplicitRef = resource.kind === 'research-state' || resource.kind === 'dataset' || resource.kind === 'evidence' || resource.kind === 'tool-result';
  if (requiresExplicitRef && !resourceRefAllowed(resource.ref, policy, resource, conversationId)) throw new ResourceAccessError(`Resource ${resource.ref} is not authorized by this conversation.`, 403);
  const capability = capabilityFor(resource.kind);
  if (capability && policy && !policy.capabilities.includes(capability)) {
    throw new ResourceAccessError(`Resource ${resource.ref} requires the ${capability} capability.`, 403);
  }
  if (resource.kind === 'evidence' && policy && !policy.capabilities.includes('scientific') && !policy.capabilities.includes('literature')) {
    throw new ResourceAccessError(`Resource ${resource.ref} requires the literature or scientific capability.`, 403);
  }
  if (resource.kind === 'job' && policy && (policy.resourceAccess === 'explicit' ? !isAuthorizedJob(policy, resource.id!) : !policy.capabilities.includes('execution'))) {
    throw new ResourceAccessError(`Resource ${resource.ref} requires an explicit job grant or the execution capability.`, 403);
  }
}

function isAuthorizedJob(policy: ContextPolicy | undefined, jobId: string): boolean {
  return !policy || policy.resourceAccess === 'project' || policy.resourceRefs.some((ref) => ref === `job://${jobId}` || ref === `job://${jobId}/log`);
}

export function createResourceReader(dependencies: ResourceReaderDependencies) {
  const identity = async (projectId: string, ref: string, context: Context): Promise<ResourceIdentity> => {
    const toolResult = /^tool-result:\/\/(\d+)\/([a-f0-9]{64})$/.exec(ref);
    if (toolResult) {
      const ownerConversationId = conversationIdFromUri(toolResult[1]!);
      const ownerBinding = await dependencies.getBinding(ownerConversationId, context);
      if (ownerBinding.projectId !== projectId) throw new ResourceAccessError(`Resource ${ref} does not belong to project ${projectId}.`, 403);
      return { kind: 'tool-result', ref, ownerConversationId, id: toolResult[2]! };
    }
    if (ref === 'project://AGENTS.md') return { kind: 'project', ref, path: 'AGENTS.md' };
    const research = /^research-state:\/\/(\d+)\/([^/]+)$/.exec(ref);
    if (research) {
      const ownerConversationId = conversationIdFromUri(research[1]!);
      const ownerBinding = await dependencies.getBinding(ownerConversationId, context);
      if (ownerBinding.projectId !== projectId) throw new ResourceAccessError(`Resource ${ref} does not belong to project ${projectId}.`, 403);
      return { kind: 'research-state', ref, ownerConversationId, id: decodeSegment(research[2]!) };
    }
    const skill = /^skill:\/\/([^/]+)(?:\/(.*))?$/.exec(ref);
    if (skill) return { kind: 'skill', ref, id: decodeSegment(skill[1]!), ...(skill[2] ? { path: decodeSegment(skill[2]!) } : {}) };
    const memory = /^memory:\/\/project(?:\/([^#]*))?(?:#L\d+)?$/.exec(ref);
    if (memory) return { kind: 'memory', ref, ...(memory[1] ? { path: decodeSegment(memory[1]!) } : {}) };
    const dataset = /^dataset:\/\/([^/]+)$/.exec(ref);
    if (dataset) return { kind: 'dataset', ref, id: decodeSegment(dataset[1]!) };
    const evidence = /^evidence:\/\/([^/]+)$/.exec(ref);
    if (evidence) return { kind: 'evidence', ref, id: decodeSegment(evidence[1]!) };
    const artifact = /^artifact:\/\/([^/]+)$/.exec(ref);
    if (artifact) return { kind: 'artifact', ref, id: decodeSegment(artifact[1]!) };
    const job = /^job:\/\/([^/]+)(\/log)?$/.exec(ref);
    if (job) return { kind: 'job', ref, id: decodeSegment(job[1]!), ...(job[2] ? { path: 'log' } : {}) };
    throw new ResourceAccessError(`Unsupported resource reference: ${ref}`);
  };

  const resolve = async (projectId: string, resource: ResourceIdentity, policy: ContextPolicy | undefined, context: Context, includeContent: boolean, conversationId?: ConversationId): Promise<ResolvedResource> => {
    assertPolicy(resource, policy, conversationId);
    if (resource.kind === 'project') {
      if (!includeContent) {
        const files = await readdir(dependencies.services.workspace(projectId));
        if (!files.includes('AGENTS.md')) throw new ResourceAccessError(`${resource.ref} was not found in project ${projectId}.`);
      }
      return { ...resource, ...(includeContent ? { content: await readProjectInstructions(dependencies.services.workspace(projectId), resource.ref) } : {}) };
    }
    if (resource.kind === 'tool-result') {
      if (!includeContent) {
      await readResourceOutput(dependencies.dataDir, String(resource.ownerConversationId), resource.id!, 0, 1);
        return resource;
      }
      return { ...resource, content: '' };
    }
    if (resource.kind === 'research-state') {
      const saved = await (await dependencies.getHarness()).snapshot(ResearchStateDoc, resource.ownerConversationId!, context);
      if (!saved || !Object.hasOwn(saved.state, resource.id!)) throw new ResourceAccessError(`Research-state resource ${resource.ref} was not found.`);
      return { ...resource, ...(includeContent ? { content: JSON.stringify({ [resource.id!]: saved.state[resource.id!] }, null, 2) } : {}) };
    }
    if (resource.kind === 'skill') {
      const skills = await dependencies.listSkills(projectId);
      if (!skills.some((item) => item.name === resource.id)) throw new ResourceAccessError(`Skill ${resource.id} does not belong to project ${projectId}.`, 403);
      if (!includeContent && !resource.path) return resource;
      const read = () => resource.path
        ? dependencies.readSkillResource(projectId, resource.id!, resource.path)
        : dependencies.readSkill(projectId, resource.id!).then((skill) => skill.content);
      const result = await readSkillText(read, resource.ref);
      if (!includeContent) return resource;
      return { ...resource, content: result };
    }
    if (resource.kind === 'memory') {
      if (!resource.path) throw new ResourceAccessError('Memory references must identify one file; use memory search to discover items.');
      const scopes = policy?.memoryScopes ?? ['project'];
      const store = await dependencies.getMemory(projectId);
      const records = await Promise.all(scopes.map((scope) => {
        const prefix = `memory/${scope}/`;
        const id = resource.path!.startsWith(prefix) ? resource.path!.slice(prefix.length).replace(/\.md$/u, '') : resource.path!;
        return store.get(id, scope);
      }));
      const record = records.find((candidate): candidate is MemoryRecord => candidate !== null);
      if (!record) throw new ResourceAccessError(`Memory resource ${resource.ref} is outside the authorized scopes or does not exist.`, 403);
      return { ...resource, ...(includeContent ? { content: record.content } : {}) };
    }
    if (resource.kind === 'dataset') {
      if (!dependencies.catalog) throw new ResourceAccessError('Dataset resource catalog is unavailable in this runtime.');
      const dataset = dependencies.catalog.datasets(projectId).find((item) => item.id === resource.id);
      if (!dataset || dataset.projectId !== projectId) throw new ResourceAccessError(`Dataset ${resource.id} does not belong to project ${projectId}.`, 403);
      if (!includeContent) return { ...resource, path: dataset.path };
      const inspection = await dependencies.services.inspectDataset(projectId, dataset.path);
      return { ...resource, path: dataset.path, content: JSON.stringify({ dataset, inspection }, null, 2) };
    }
    if (resource.kind === 'evidence') {
      if (!dependencies.catalog) throw new ResourceAccessError('Evidence resource catalog is unavailable in this runtime.');
      const evidence = dependencies.catalog.evidence(projectId).find((item) => item.id === resource.id);
      if (!evidence || evidence.projectId !== projectId) throw new ResourceAccessError(`Evidence ${resource.id} does not belong to project ${projectId}.`, 403);
      return { ...resource, ...(includeContent ? { content: JSON.stringify(evidence, null, 2) } : {}) };
    }
    if (resource.kind === 'artifact') {
      const artifact = dependencies.services.listArtifacts(projectId).find((item) => item.id === resource.id);
      if (!artifact || artifact.projectId !== projectId) throw new ResourceAccessError(`Artifact ${resource.id} does not belong to project ${projectId}.`, 403);
      if (policy?.resourceAccess === 'explicit' && !policy.resourceRefs.includes(resource.ref) && (!artifact.jobId || !isAuthorizedJob(policy, artifact.jobId))) {
        throw new ResourceAccessError(`Artifact ${resource.id} belongs to an unauthorized job.`, 403);
      }
      if (!includeContent) return { ...resource, path: artifact.path, ...(artifact.jobId ? { jobId: artifact.jobId } : {}) };
      return { ...resource, path: artifact.path, ...(artifact.jobId ? { jobId: artifact.jobId } : {}), content: JSON.stringify({ artifact, inspection: await dependencies.services.inspectArtifact(artifact.id) }, null, 2) };
    }
    const jobs = dependencies.listJobs?.(projectId);
    if (!jobs) throw new ResourceAccessError('Job resource catalog is unavailable in this runtime.');
    const job = jobs.find((item) => item.id === resource.id);
    if (!job || job.projectId !== projectId) throw new ResourceAccessError(`Job ${resource.id} does not belong to project ${projectId}.`, 403);
    if (policy?.resourceAccess === 'explicit' && !isAuthorizedJob(policy, job.id)) throw new ResourceAccessError(`Job ${job.id} is not authorized by this conversation.`, 403);
    if (!includeContent) return { ...resource, jobId: job.id };
    const content = resource.path === 'log'
      ? await dependencies.services.getJobLogs(job.id)
      : JSON.stringify({ id: job.id, status: job.status, exitCode: job.exitCode, error: job.error, createdAt: job.createdAt, finishedAt: job.finishedAt }, null, 2);
    return { ...resource, jobId: job.id, content };
  };

  async function validateResourceRef(projectId: string, ref: string, context: Context, policy?: ContextPolicy, conversationId?: ConversationId): Promise<void> {
    const parsed = await identity(projectId, ref, context);
    await resolve(projectId, parsed, policy, context, false, conversationId);
  }

  async function readResource(projectId: string, ref: string, offset = 0, limit = RESOURCE_PAGE_LIMIT, binding?: ConversationBinding, conversationId?: ConversationId, context: Context = BACKGROUND_CONTEXT): Promise<ResourcePage> {
    validateRange(offset, limit);
    const currentBinding = conversationId ? await dependencies.getBinding(conversationId, context) : binding;
    if (currentBinding && currentBinding.projectId !== projectId) throw new ResourceAccessError(`Resource ${ref} does not belong to project ${projectId}.`, 403);
    if (binding && currentBinding && binding.projectId !== currentBinding.projectId) throw new ResourceAccessError(`Resource ${ref} is not authorized by this conversation.`, 403);
    const parsed = await identity(projectId, ref, context);
    const resolved = await resolve(projectId, parsed, currentBinding?.policy, context, true, conversationId);
    if (resolved.kind === 'tool-result') {
      const page = await readResourceOutput(dependencies.dataDir, String(resolved.ownerConversationId), resolved.id!, offset, limit);
      return { ref: page.resourceRef, offset: page.offset, ...(page.nextOffset !== undefined ? { nextOffset: page.nextOffset } : {}), eof: page.eof, content: page.content };
    }
    return resourcePage(ref, resolved.content ?? '', offset, limit);
  }

  return { readResource, validateResourceRef };
}
