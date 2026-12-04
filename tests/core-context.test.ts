import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, type Models, type TranscriptContext } from '@earendil-works/pi-ai';
import { Harness, MemoryStorage, createRegistry, type ConversationId, type Harness as HarnessType, type JsonObject } from '@earendil-works/pi-durable';
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node';
import { createCodingTools } from '@earendil-works/pi-durable/tools';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentServices, Artifact, Dataset, Evidence, Job } from '../contracts/index.ts';
import { buildContextProjection, renderContextProjection, ResearchStateDoc, writeResearchState, type ContextProjection } from '../agent/context.ts';
import { createContextExtension, type ContextCompactionEvent, type ContextProjectionEvent } from '../agent/extensions/context.ts';
import { MAIN_CONTEXT_POLICY, type ConversationBinding, type ResourceCatalog } from '../agent/harness-policy.ts';
import { openMemoryStore } from '../agent/memory.ts';
import { createMemoryExtension } from '../agent/extensions/memory.ts';
import { pruneSupersededReadResults } from '../agent/pruning.ts';
import { ResourceAccessError } from '../agent/resource-reader.ts';
import { readSessionBinding, SessionBindingDoc, writeSessionBinding } from '../agent/session-binding.ts';
import { offloadToolOutput, readToolOutput } from '../agent/tool-results.ts';

const context = BACKGROUND_CONTEXT;

function services(workspace: string, artifacts: Artifact[] = [], jobs: Job[] = []): AgentServices {
  return {
    workspace: () => workspace,
    inspectDataset: async (_projectId, path) => ({ path, inspected: true }),
    inspectEnvironment: async () => ({}),
    submitJob: async () => { throw new Error('unused'); },
    getJob: (id) => {
      const job = jobs.find((item) => item.id === id);
      if (!job) throw new Error(`Unknown job ${id}`);
      return job;
    },
    getJobLogs: async (id) => `log:${id}`,
    cancelJob: async (id) => {
      const job = jobs.find((item) => item.id === id);
      if (!job) throw new Error(`Unknown job ${id}`);
      return job;
    },
    listArtifacts: (projectId) => artifacts.filter((item) => item.projectId === projectId),
    inspectArtifact: async (id) => ({ id }),
    validateResult: async (_projectId, path) => ({ path }),
    searchPapers: async () => [],
    readPaper: async (_projectId, id) => ({ id }),
    emit: () => {},
  };
}

function catalogFor(projectId: string): ResourceCatalog {
  const datasets: Dataset[] = [
    { id: 'ds-match', projectId, path: 'cohort.vcf', name: 'LD K8 QC cohort', version: '1', metadata: { assay: 'genotyping' } },
    { id: 'ds-unrelated', projectId, path: 'tomato.csv', name: 'Tomato greenhouse photographs', version: '1', metadata: {} },
  ];
  const evidence: Evidence[] = [
    { id: 'ev-match', projectId, title: 'LD K8 QC cohort analysis', url: 'https://example.invalid/match', doi: '10.1000/match', abstract: 'LD and QC methods for the K8 cohort.', source: 'fixture', sourceId: 'paper-match' },
    { id: 'ev-unrelated', projectId, title: 'Tomato greenhouse photographs', url: 'https://example.invalid/unrelated', abstract: 'Images of plants.', source: 'fixture', sourceId: 'paper-unrelated' },
  ];
  return {
    datasets: (id) => datasets.filter((item) => item.projectId === id),
    evidence: (id) => evidence.filter((item) => item.projectId === id),
  };
}

function jobRecord(id: string, sessionId: string, conversationId?: string): Job {
  return {
    id,
    projectId: 'project-a',
    sessionId,
    status: 'running',
    spec: {
      projectId: 'project-a', sessionId, command: 'Rscript analyze.R', args: [], cpus: 1, idempotencyKey: id,
      ...(conversationId ? { nativeContext: { conversationId, toolTaskId: `tool-${id}` } } : {}),
    },
    createdAt: new Date(0).toISOString(),
    logPath: `${id}.log`,
    receiptPath: `${id}.json`,
  };
}

interface Fixture {
  workspace: string;
  dataDir: string;
  harness: HarnessType;
  models: Models;
  faux: ReturnType<typeof fauxProvider>;
  conversationId: ConversationId;
  binding: ConversationBinding;
  contextExtension: ReturnType<typeof createContextExtension>;
  memory: Awaited<ReturnType<typeof openMemoryStore>>;
  compactionEvents: ContextCompactionEvent[];
  projectionEvents: ContextProjectionEvent[];
  close(): Promise<void>;
}

async function fixture(options: {
  modelId?: string;
  contextWindow?: number;
  binding?: ConversationBinding;
  skills?: Array<{ name: string; description: string }>;
  artifacts?: Artifact[];
  jobs?: Job[];
  compaction?: { enabled: boolean; reserveTokens: number; keepRecentTokens: number; backgroundTokens: number };
  coding?: boolean;
} = {}): Promise<Fixture> {
  const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-context-'));
  const dataDir = join(workspace, '.agent-data');
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(workspace, 'AGENTS.md'), 'Project rule: check inputs and preserve source data.\n');
  const faux = fauxProvider({ models: [{ id: options.modelId ?? 'context-test', contextWindow: options.contextWindow ?? 32_768, maxTokens: 2_000 }] });
  const models = createModels();
  models.setProvider(faux.provider);
  const registry = createRegistry();
  let harness!: HarnessType;
  const catalog = catalogFor('project-a');
  const memory = await openMemoryStore(workspace);
  const resourceEvents: ContextCompactionEvent[] = [];
  const projectionEvents: ContextProjectionEvent[] = [];
  const testServices = services(workspace, options.artifacts, options.jobs);
  const testSkills = options.skills ?? [];
  const contextExtension = createContextExtension({
    dataDir,
    getHarness: async () => harness,
    getBinding: (conversationId, ctx) => readSessionBinding(harness, conversationId, ctx),
    services: testServices,
    catalog,
    models,
    getMemory: async () => memory,
    listSkills: async () => testSkills.map((item) => ({ ...item, path: `${item.name}/SKILL.md`, disableModelInvocation: false })),
    readSkill: async (_projectId, name) => ({ content: `Instructions for ${name}`, path: `${name}/SKILL.md` }),
    readSkillResource: async (_projectId, name, path) => `Resource for ${name}/${path}`,
    listJobs: () => options.jobs ?? [],
    onCompaction: (event) => { resourceEvents.push(event); },
    onProjection: (event) => { projectionEvents.push(event); },
  });
  registry.install(contextExtension.extension);
  const memoryExtension = createMemoryExtension({
    storeForProject: async () => memory,
    getBinding: (conversationId, ctx) => readSessionBinding(harness, conversationId, ctx),
  });
  registry.install(memoryExtension);
  const coding = options.coding ? createCodingTools() : undefined;
  if (coding) registry.install(coding);
  harness = await Harness.open(new MemoryStorage(), {
    models,
    registry,
    settings: {
      compaction: options.compaction ?? { enabled: false, reserveTokens: 1_024, keepRecentTokens: 100, backgroundTokens: 0 },
    },
    env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? workspace }),
  }, context);
  const binding = options.binding ?? {
    projectId: 'project-a', sessionId: 'session-a', policy: { ...MAIN_CONTEXT_POLICY },
  };
  const extensions = coding ? [contextExtension.extension, memoryExtension, coding] : [contextExtension.extension, memoryExtension];
  const conversation = await harness.createConversation({
    ownership: { kind: 'ownerless' },
    agent: {
      model: { provider: faux.provider.id, modelId: options.modelId ?? 'context-test' },
      extensions,
      cwd: workspace,
      compaction: options.compaction ?? { enabled: false, reserveTokens: 1_024, keepRecentTokens: 100, backgroundTokens: 0 },
    },
  }, context);
  await writeSessionBinding(harness, conversation.id, binding, context);
  return {
    workspace,
    dataDir,
    harness,
    models,
    faux,
    conversationId: conversation.id,
    binding,
    contextExtension,
    memory,
    compactionEvents: resourceEvents,
    projectionEvents,
    async close() {
      await harness.close(context);
      await memory.close();
      await rm(workspace, { recursive: true, force: true });
    },
  };
}

function requestText(request: TranscriptContext): string {
  return JSON.stringify(request.messages);
}

test('full projection protects HOT context and reports optional sources omitted by budget', () => {
  const projection = buildContextProjection([
    { id: 'task:current', title: 'Current task', layer: 'hot', priority: 110, content: 'required task fact '.repeat(100) },
    { id: 'dataset:optional', title: 'Optional dataset', layer: 'warm', priority: 10, content: 'optional' },
  ], { modelWindowTokens: 500, messageTokens: 250, toolTokens: 100, baseTokens: 100, reserveTokens: 100 });
  assert.equal(projection.researchBudgetTokens, 0);
  assert.ok(projection.selected.some(({ id }) => id === 'task:current'));
  assert.ok(projection.capacityShortfallTokens > 0);
  assert.ok(projection.omitted.some(({ id }) => id === 'dataset:optional'));
  assert.match(renderContextProjection(projection), /required task fact/);
});

test('tool-result UTF-8 byte pages join without replacement characters and reject continuation-byte offsets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evopilot-context-utf8-'));
  const original = 'α🧬汉字é🙂'.repeat(12_000);
  try {
    const saved = await offloadToolOutput(dir, '17', original);
    const pages: string[] = [];
    let offset = 0;
    for (;;) {
      const page = await readToolOutput(dir, '17', saved.id, offset, 1_024);
      pages.push(page.content);
      if (page.eof) break;
      assert.ok(page.nextOffset !== undefined);
      offset = page.nextOffset!;
    }
    assert.equal(pages.join(''), original);
    await assert.rejects(readToolOutput(dir, '17', saved.id, 1, 128), /UTF-8 character boundary/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resource reader applies child policy, project identity, UTF-8-safe result lookup, and scoped memory metadata', async () => {
  const binding: ConversationBinding = {
    projectId: 'project-a', sessionId: 'fresh-session',
    policy: { history: 'fresh', memory: 'none', memoryScopes: ['project'], resourceRefs: [], resourceAccess: 'explicit', capabilities: ['skills', 'memory'] },
  };
  const current = await fixture({ binding, skills: [{ name: 'python-repl', description: 'Run Python code in a persistent namespace.' }] });
  try {
    await current.harness.commit(async (tx) => {
      const doc = await tx.doc(SessionBindingDoc, current.conversationId);
      doc.binding = binding;
    }, context);
    await current.harness.commit(async (tx) => {
      const document = await tx.doc(ResearchStateDoc, current.conversationId);
      document.state = { objective: 'private state from the parent' };
    }, context);
    await current.contextExtension.readResource('project-a', 'project://AGENTS.md', 0, 1_000, binding, current.conversationId, context);
    const skill = await current.contextExtension.readResource('project-a', 'skill://python-repl', 0, 100, binding, current.conversationId, context);
    assert.match(skill.content, /Instructions for python-repl/);
    await current.memory.upsert({ id: 'notes/analysis', content: 'Allowed memory content.', scope: 'project' });
    await current.memory.upsert({ id: 'private', content: 'Private user memory.', scope: 'user' });
    const projectMemory = await current.contextExtension.readResource('project-a', 'memory://project/memory%2Fproject%2Fnotes%2Fanalysis.md', 0, 100, binding, current.conversationId, context);
    assert.equal(projectMemory.content, 'Allowed memory content.');
    await assert.rejects(
      current.contextExtension.readResource('project-a', 'memory://project/memory%2Fuser%2Fprivate.md', 0, 100, binding, current.conversationId, context),
      (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 403,
    );
    await assert.rejects(
      current.contextExtension.readResource('project-a', `research-state://${current.conversationId}/objective`, 0, 100, binding, current.conversationId, context),
      (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 403,
    );
    const archived = await offloadToolOutput(current.dataDir, String(current.conversationId), 'Fresh may reread its own archived output.');
    const ownRef = `tool-result://${current.conversationId}/${archived.id}`;
    assert.match((await current.contextExtension.readResource('project-a', ownRef, 0, 100, binding, current.conversationId, context)).content, /Fresh may reread/);
    await assert.rejects(
      current.contextExtension.readResource('project-b', ownRef, 0, 100, binding, current.conversationId, context),
      (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 403,
    );
    await assert.rejects(current.contextExtension.validateResourceRef('project-a', `tool-result://${current.conversationId}/${'f'.repeat(64)}`, context, binding.policy, current.conversationId), (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 404);
    await assert.rejects(current.contextExtension.readResource('project-a', 'skill://bad%ZZname', 0, 10, binding, current.conversationId, context), (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 400);
  } finally {
    await current.close();
  }
});

test('explicit job grants permit reviewer read access, artifacts inherit authorized jobs, and active jobs stay session scoped', async () => {
  const job = jobRecord('job-current', 'session-a');
  const artifacts: Artifact[] = [
    { id: 'artifact-orphan', projectId: 'project-a', path: 'orphan.txt', name: 'Orphan', sha256: '0'.repeat(64), validation: 'unknown', provenance: {} },
    { id: 'artifact-current', projectId: 'project-a', jobId: job.id, path: 'result.txt', name: 'LD result', sha256: '1'.repeat(64), validation: 'valid', provenance: {} },
  ];
  const reviewer: ConversationBinding = {
    projectId: 'project-a', sessionId: 'session-a',
    policy: { history: 'fresh', memory: 'none', memoryScopes: [], resourceRefs: [`job://${job.id}/log`], resourceAccess: 'explicit', capabilities: ['literature'] },
  };
  const current = await fixture({ binding: reviewer, jobs: [job], artifacts });
  try {
    const log = await current.contextExtension.readResource('project-a', `job://${job.id}/log`, 0, 100, reviewer, current.conversationId, context);
    assert.equal(log.content, `log:${job.id}`);
    await current.contextExtension.validateResourceRef('project-a', `job://${job.id}/log`, context, reviewer.policy, current.conversationId);
    await current.harness.commit(async (tx) => {
      const document = await tx.doc(SessionBindingDoc, current.conversationId);
      document.binding = { ...reviewer, policy: { ...reviewer.policy, capabilities: ['literature', 'scientific'] } };
    }, context);
    const linked = await current.contextExtension.readResource('project-a', 'artifact://artifact-current', 0, 2_000, reviewer, current.conversationId, context);
    assert.match(linked.content, /LD result/);
    await assert.rejects(current.contextExtension.readResource('project-a', 'artifact://artifact-orphan', 0, 100, reviewer, current.conversationId, context), (error: unknown) => error instanceof ResourceAccessError && error.statusCode === 403);
  } finally {
    await current.close();
  }

  const scoped = await fixture({ jobs: [job, jobRecord('job-other-session', 'session-b')] });
  try {
    const projection = await scoped.contextExtension.getContext(scoped.conversationId, context);
    assert.ok(projection.selected.some(({ id }) => id === 'job:job-current'));
    assert.equal(projection.selected.some(({ id }) => id === 'job:job-other-session'), false);
  } finally {
    await scoped.close();
  }
});

test('native provider request selects relevant dataset/evidence and avoids common-word skill matches', async () => {
  const skills = [
    { name: 'python-repl', description: 'Use the Python REPL for interactive calculations.' },
    ...Array.from({ length: 11 }, (_, index) => ({ name: `general-${index}`, description: 'Use the tools to complete the requested analysis.' })),
  ];
  const current = await fixture({ skills });
  const requests: TranscriptContext[] = [];
  try {
    current.faux.setResponses([
      (request) => { requests.push(request); return fauxAssistantMessage('The calculation is verified.'); },
      (request) => { requests.push(request); return fauxAssistantMessage('The LD cohort resources are selected.'); },
    ]);
    const conversation = await current.harness.conversation(current.conversationId, context);
    assert.ok(conversation);
    const first = await conversation.submit({ type: 'input', content: 'Use the Python REPL to verify a calculation.' }, context);
    await first.wait(context);
    const firstProjection = await current.contextExtension.getContext(current.conversationId, context);
    assert.ok(firstProjection.selected.some(({ id }) => id === 'skill:python-repl'));
    assert.equal(firstProjection.selected.filter(({ id }) => id.startsWith('skill:')).length, 1);

    const second = await conversation.submit({ type: 'input', content: 'Analyze the LD K8 QC cohort.' }, context);
    await second.wait(context);
    const nativeRequest = requestText(requests[1]!);
    assert.match(nativeRequest, /dataset:\s*"ds-match"|ds-match/);
    assert.match(nativeRequest, /evidence:\s*"ev-match"|ev-match/);
    assert.doesNotMatch(nativeRequest, /ds-unrelated|ev-unrelated/);
    const projection: ContextProjection | undefined = current.projectionEvents.at(-1)?.projection;
    assert.ok(projection);
    const escapedProjection = JSON.stringify(renderContextProjection(projection)).slice(1, -1);
    assert.ok(nativeRequest.includes(escapedProjection), 'the provider request must carry the complete rendered projection captured by beforeRequest');
    assert.match(nativeRequest, /<evopilot-project>/);
    assert.doesNotMatch(nativeRequest, /<evopilot-research-context>/, 'research section uses the same untagged form that the budget measures');
    assert.equal(requests.length, 2, 'assertions inspect the provider request after native GenerationTask hooks');
  } finally {
    await current.close();
  }
});

test('native GenerationTask prunes only a superseded read result and the provider can recover its full archive', async () => {
  const current = await fixture({ coding: true, contextWindow: 32_768 });
  const content = 'ORIGINAL_READ_CONTENT_'.repeat(700);
  await writeFile(join(current.workspace, 'data.txt'), `${content}\n`, 'utf8');
  const requests: TranscriptContext[] = [];
  const prunedRefs: string[] = [];
  try {
    current.faux.setResponses([
      (request) => { requests.push(request); return fauxAssistantMessage(fauxToolCall('read', { path: 'data.txt', offset: 1, limit: 20 }), { stopReason: 'toolUse' }); },
      (request) => { requests.push(request); return fauxAssistantMessage(fauxToolCall('write', { path: 'data.txt', content: 'UPDATED_CONTENT\n' }), { stopReason: 'toolUse' }); },
      (request) => { requests.push(request); return fauxAssistantMessage(fauxToolCall('read', { path: 'data.txt', offset: 1, limit: 20 }), { stopReason: 'toolUse' }); },
      (request) => {
        requests.push(request);
        const reference = requestText(request).match(/tool-result:\/\/\d+\/[a-f0-9]{64}/)?.[0];
        assert.ok(reference, 'the native request should replace the old read output with its archived URI');
        prunedRefs.push(reference);
        return fauxAssistantMessage(fauxToolCall('read_resource', { ref: reference, offset: 0, limit: 30_000 }), { stopReason: 'toolUse' });
      },
      (request) => { requests.push(request); return fauxAssistantMessage('The archived original is readable.'); },
    ]);
    const conversation = await current.harness.conversation(current.conversationId, context);
    assert.ok(conversation);
    const submission = await conversation.submit({ type: 'input', content: 'Read the file, update it, reread it, then recover the original read.' }, context);
    const settled = await submission.wait(context);
    assert.equal(settled.status, 'done');
    assert.equal(requests.length, 5);
    assert.match(requestText(requests[3]!), /Older read of data\.txt was superseded/);
    assert.ok(prunedRefs[0]);
    assert.match(requestText(requests[4]!), /ORIGINAL_READ_CONTENT_/);
    const transcript = JSON.stringify((await conversation.context(context)).messages);
    assert.match(transcript, /ORIGINAL_READ_CONTENT_/);
    assert.match(transcript, /UPDATED_CONTENT/);
  } finally {
    await current.close();
  }
});

test('native manual compaction records verified continuity and a new user task wins afterward', async () => {
  const current = await fixture({
    contextWindow: 65_536,
    compaction: { enabled: false, reserveTokens: 1_024, keepRecentTokens: 100, backgroundTokens: 0 },
  });
  const providerRequests: TranscriptContext[] = [];
  try {
    const missingRef=`tool-result://${current.conversationId}/${"b".repeat(64)}`;
    await writeSessionBinding(current.harness,current.conversationId,{...current.binding,policy:{...current.binding.policy,resourceRefs:[missingRef]}},context);
    await writeResearchState(current.harness, current.conversationId, {
      objective: 'Preserve the LD K8 analysis objective.',
      dataset_refs: ['dataset://ds-match'],
    }, context);
    const conversation = await current.harness.conversation(current.conversationId, context);
    assert.ok(conversation);
    current.faux.setResponses([
      (request) => { providerRequests.push(request); return fauxAssistantMessage('First turn complete.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Second turn complete.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Native compaction summary.'); },
      (request) => {
        providerRequests.push(request);
        assert.match(requestText(request), /dataset:\/\/ds-match/);
        return fauxAssistantMessage(fauxToolCall('read_resource', { ref: 'dataset://ds-match', offset: 0, limit: 2_000 }), { stopReason: 'toolUse' });
      },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('The preserved dataset is readable.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Continuing with the new task.'); },
    ]);
    const first = await conversation.submit({ type: 'input', content: `Please remember that the confirmed cohort reference is dataset ds-match.\n${'Old analysis context. '.repeat(70)}` }, context);
    await first.wait(context);
    const second = await conversation.submit({ type: 'input', content: 'Recent context before compaction. '.repeat(80) }, context);
    await second.wait(context);
    const taskId = await conversation.compact('Keep the preserved dataset references available.', context);
    const completed = await current.harness.waitForTask(taskId, context);
    assert.equal(completed.state.status, 'terminal');
    if (completed.state.status !== 'terminal') throw new Error('Compaction did not reach a terminal state.');
    assert.equal(completed.state.outcome.status, 'completed');
    const submissionId = completed.state.outcome.status === 'completed' ? completed.state.outcome.result.submissionId : undefined;
    if (submissionId !== undefined) {
      const summaryWrite = await current.harness.submission(submissionId, context);
      assert.ok(summaryWrite);
      assert.equal((await summaryWrite.wait(context)).status, 'done');
    }
    const state = await current.harness.snapshot(ResearchStateDoc, current.conversationId, context);
    assert.equal(state?.continuity?.task, 'Recent context before compaction. '.repeat(80));
    assert.ok(state?.continuity?.hotKeys.includes('objective'));
    assert.ok(state?.continuity?.resourceRefs.includes('dataset://ds-match'));
    assert.ok(state?.continuity?.sourceEntryIds.length);
    const flushed = await current.memory.search('confirmed cohort reference');
    assert.ok(flushed.some(({ text }) => text.includes('confirmed cohort reference is dataset ds-match')));
    assert.equal(current.faux.state.callCount, 3, 'two native generations and the native CompactionTask summary ran');
    assert.equal(current.compactionEvents.at(-1)?.reason, 'manual');
    assert.deepEqual(current.compactionEvents.at(-1)?.missingResourceRefs,[missingRef]);
    const resumedProjection = await current.contextExtension.getContext(current.conversationId, context);
    assert.ok(resumedProjection.selected.some(({ resourceRef }) => resourceRef === 'dataset://ds-match'), JSON.stringify(resumedProjection.selected.map(({ id, resourceRef }) => ({ id, resourceRef }))));

    const resumed = await conversation.submit({ type: 'input', content: 'Continue the LD analysis.' }, context);
    await resumed.wait(context);
    const resumedRequest = requestText(providerRequests[3]!);
    assert.match(resumedRequest, /LD K8 QC cohort/);
    assert.match(requestText(providerRequests[4]!), /LD K8 QC cohort/);

    const continued = await conversation.submit({ type: 'input', content: 'New task: inspect only the unrelated tomato experiment.' }, context);
    await continued.wait(context);
    const lastRequest = requestText(providerRequests.at(-1)!);
    assert.match(lastRequest, /New task: inspect only the unrelated tomato experiment/);
    assert.match(lastRequest, /New task: inspect only the unrelated tomato experiment/);
    const latestProjection = await current.contextExtension.getContext(current.conversationId, context);
    assert.equal(latestProjection.selected.find(({ id }) => id === 'task:current')?.content, 'New task: inspect only the unrelated tomato experiment.');
    assert.ok(latestProjection.selected.some(({ resourceRef }) => resourceRef === 'dataset://ds-match'));
    assert.equal(providerRequests.length, 6);
  } finally {
    await current.close();
  }
});

test('native automatic overflow compaction invokes the same continuity hook and resumes generation', async () => {
  const current = await fixture({
    contextWindow: 8_192,
    compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 1_200, backgroundTokens: 0 },
  });
  const nativeBinding = { ...current.binding, task: 'Automatic compaction must preserve this task.' };
  await writeSessionBinding(current.harness, current.conversationId, nativeBinding, context);
  const providerRequests: TranscriptContext[] = [];
  try {
    current.faux.setResponses([
      (request) => { providerRequests.push(request); return fauxAssistantMessage('First turn complete.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Second turn complete.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Native automatic summary.'); },
      (request) => { providerRequests.push(request); return fauxAssistantMessage('Automatic compaction resumed the turn.'); },
    ]);
    const conversation = await current.harness.conversation(current.conversationId, context);
    assert.ok(conversation);
    const first = await conversation.submit({ type: 'input', content: 'A'.repeat(5_000) }, context);
    await first.wait(context);
    const second = await conversation.submit({ type: 'input', content: 'B'.repeat(20_000) }, context);
    await second.wait(context);
    const third = await conversation.submit({ type: 'input', content: 'C'.repeat(5_000) }, context);
    await third.wait(context);
    const documents = await current.harness.snapshot(ResearchStateDoc, current.conversationId, context);
    assert.ok(providerRequests.some((request) => requestText(request).includes('context summarization assistant')));
    assert.ok(documents?.continuity?.task === nativeBinding.task);
    assert.equal(current.compactionEvents.some(({ reason }) => reason === 'threshold' || reason === 'overflow'), true);
    const summaryRequest = providerRequests.find((request) => requestText(request).includes('context summarization assistant'));
    assert.ok(summaryRequest, 'automatic compaction must make the native summary request');
    assert.match(requestText(providerRequests.at(-1)!), /Automatic compaction resumed the turn|C{100}/);
  } finally {
    await current.close();
  }
});

test('pruning leaves tool call/result pairing intact and archives only when the reference saves tokens', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evopilot-context-prune-unit-'));
  const content = 'previous output '.repeat(500);
  try {
    const call = (id: string, name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args, { id }), { stopReason: 'toolUse' });
    const toolResult = (toolCallId: string, toolName: string, text: string) => ({ role: 'toolResult' as const, toolCallId, toolName, content: [{ type: 'text' as const, text }], isError: false, timestamp: Date.now() });
    const messages = [
      call('read-1', 'read', { path: 'file.txt', offset: 1, limit: 100 }),
      toolResult('read-1', 'read', content),
      call('write-1', 'write', { path: 'file.txt', content: 'new' }),
      toolResult('write-1', 'write', 'written'),
      call('read-2', 'read', { path: 'file.txt', offset: 1, limit: 100 }),
      toolResult('read-2', 'read', 'current'),
    ];
    const result = await pruneSupersededReadResults(messages, { dataDir: dir, conversationId: '27' });
    assert.equal(result.pruned.length, 1);
    assert.equal(result.messages.length, messages.length);
    assert.deepEqual(result.messages[0], messages[0]);
    assert.equal(result.messages[1]?.role, 'toolResult');
    assert.equal(result.messages[2]?.role, 'assistant');
    assert.match(JSON.stringify(result.messages[1]), /tool-result:\/\/27\//);
    const resource = result.pruned[0]!.resourceRef;
    const id = resource.split('/').at(-1)!;
    assert.equal((await readToolOutput(dir, '27', id)).content, content);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Selective retains confirmed HOT constraints even without query word overlap', async()=>{
 const f=await fixture({binding:{projectId:'project-a',sessionId:'session-a',task:'Review variance estimates',policy:{...MAIN_CONTEXT_POLICY,history:'selective'}}});
 try{await writeResearchState(f.harness,f.conversationId,{scientific_constraints:{build:'GRCh37'},confirmed_parameters:{threshold:160000}},context);const projection=await f.contextExtension.getContext(f.conversationId);assert.ok(projection.selected.some(item=>item.id==='research-state:confirmed_parameters'));}finally{await f.close();}
});
test('missing authorized output is reported without preventing the next model request',async()=>{
 const f=await fixture();try{await writeSessionBinding(f.harness,f.conversationId,{...f.binding,policy:{...f.binding.policy,resourceRefs:[`tool-result://${f.conversationId}/${'a'.repeat(64)}`]}},context);const projection=await f.contextExtension.getContext(f.conversationId);assert.ok(projection.selected.some(item=>JSON.stringify(item.content).includes('unavailable')));f.faux.setResponses([fauxAssistantMessage('Please supply the missing output.')]);const conversation=(await f.harness.conversation(f.conversationId,context))!;assert.equal((await(await conversation.submit({type:'input',content:'Continue'},context)).wait(context)).status,'done');}finally{await f.close();}
});
