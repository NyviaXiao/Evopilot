import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Artifact, Dataset, Evidence, Job, Project, Session } from '../contracts/index.ts';
import { createApp, type AppDependencies } from '../server/app.ts';

test('closing the application disconnects its active SSE without requiring a browser disconnect',async()=>{
 const deps=dependencies();const project=deps.registry.createProject('shutdown fixture');
 deps.registry.appendEvent(project.id,undefined,'fixture.ready',{});
 const app=createApp(deps);await app.listen({host:'127.0.0.1',port:0});
 const address=app.server.address();assert.ok(address&&typeof address!=='string');
 const controller=new AbortController();
 try{
  const response=await fetch(`http://127.0.0.1:${address.port}/api/projects/${project.id}/events`,{headers:{authorization:'Bearer test-token'},signal:controller.signal});
  assert.equal(response.status,200);
  await Promise.race([app.close(),new Promise<never>((_resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('SSE prevented shutdown')),1500);timer.unref();})]);
 }finally{controller.abort();await app.close();}
});

function dependencies(workspace = 'C:/workspace/project-1', artifactPath?: string): AppDependencies {
  const projects: Project[] = [];
  const sessions: Session[] = [];
  const datasets: Dataset[] = [];
  const artifacts: Artifact[] = [];
  if (artifactPath) artifacts.push({ id: 'artifact-1', projectId: 'project-1', path: artifactPath, name: path.basename(artifactPath), sha256: 'abc123', validation: 'file_integrity_passed', provenance: { source: 'test' } });
  const evidence: Evidence[] = [];
  const events: Array<{ id: number; projectId: string; sessionId?: string; type: string; data: unknown; createdAt: string }> = [];
  const job: Job = {
    id: 'job-1', projectId: 'project-1', status: 'running',
    spec: { projectId: 'project-1', command: 'python', args: ['analysis.py'], cpus: 1, idempotencyKey: 'once' },
    createdAt: new Date(0).toISOString(), logPath: 'run.log', receiptPath: 'receipt.json'
  };
  const calls: string[] = [];
  return {
    apiToken: 'test-token',
    registry: {
      listProjects: () => projects,
      createProject(name) {
        const project = { id: 'project-1', name, workspace, createdAt: new Date(0).toISOString() };
        projects.push(project);
        return project;
      },
      getProject: id => projects.find(project => project.id === id)!,
      listSessions: projectId => sessions.filter(session => session.projectId === projectId),
      createSession(projectId, title, conversationId) {
        const session = { id: 'session-1', projectId, title, conversationId, createdAt: new Date(0).toISOString() };
        sessions.push(session);
        return session;
      },
      setSessionConversationId(sessionId, conversationId) {
        const session = sessions.find(item => item.id === sessionId)!;
        session.conversationId = conversationId;
      },
      getSession: id => sessions.find(session => session.id === id)!,
      listDatasets: projectId => datasets.filter(dataset => dataset.projectId === projectId),
      listArtifacts: projectId => artifacts.filter(artifact => artifact.projectId === projectId),
      getArtifact: id => artifacts.find(artifact => artifact.id === id)!,
      listEvidence: projectId => evidence.filter(item => item.projectId === projectId),
      appendEvent(projectId, sessionId, type, data) {
        const event = { id: events.length + 1, projectId, sessionId, type, data, createdAt: new Date(0).toISOString() };
        events.push(event);
        return event;
      },
      listEvents: (projectId, afterId = 0) => events.filter(event => event.projectId === projectId && event.id > afterId),
      getResearchState: () => ({ objective: 'PCA by population' }),
      setResearchState: () => undefined
    },
    services: {
      workspace: () => workspace,
      inspectDataset: async (projectId, filePath) => {
        const existing = datasets.find(item => item.projectId === projectId && item.path === filePath);
        if (existing) return existing;
        const dataset: Dataset = { id: `dataset-${datasets.length + 1}`, projectId, path: filePath, name: path.basename(filePath), version: 'size:48;mtime:0', metadata: { samples: 12 } };
        datasets.push(dataset);
        return dataset;
      },
      inspectEnvironment: async () => ({ python: '3.12' }),
      submitJob: async spec => ({ ...job, spec }),
      getJob: () => job,
      getJobLogs: async () => 'analysis complete',
      cancelJob: async () => ({ ...job, status: 'cancelled' }),
      listArtifacts: projectId => artifacts.filter(artifact => artifact.projectId === projectId),
      inspectArtifact: async id => artifacts.find(artifact => artifact.id === id),
      validateResult: async (_projectId, path) => ({ path, valid: true }),
      searchPapers: async (_projectId, query) => [{ title: `Evidence for ${query}` }],
      readPaper: async (_projectId, id) => ({ id }),
      emit: (projectId, sessionId, type, data) => {
        events.push({ id: events.length + 1, projectId, sessionId, type, data, createdAt: new Date(0).toISOString() });
      },
      listJobs: () => [job]
    },
    agent: {
      status: async () => ({ ready: true, provider: 'test-provider' }),
      openSession: async () => 'conversation-1',
      runAgent: async ({ projectId, sessionId, prompt, onEvent }) => {
        calls.push(prompt);
        onEvent({ type: 'chat.message', data: { role: 'assistant', content: 'PCA completed.' } });
        return { requestId: 'request-1', answer: 'PCA completed.' };
      },
      contextControl: async () => undefined,
      listSkills: async () => [{ name: 'population-structure', description: 'PCA methods', path: 'skills/population-structure/SKILL.md' }],
      readSkill: async (_projectId, name) => ({ content: 'Run PCA.', path: `skills/${name}/SKILL.md` }),
      readMemory: async () => 'Use GRCh38.',
      saveMemory: (_projectId, content) => { calls.push(content); }
    }
  };
}

test('API requires bearer auth and creates persistent projects and sessions', async () => {
  const app = createApp(dependencies());
  const denied = await app.inject({ method: 'GET', url: '/api/projects' });
  assert.equal(denied.statusCode, 401);

  const headers = { authorization: 'Bearer test-token' };
  const projectResponse = await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Population study' } });
  assert.equal(projectResponse.statusCode, 201);
  assert.equal(projectResponse.json().name, 'Population study');

  const sessionResponse = await app.inject({ method: 'POST', url: '/api/projects/project-1/sessions', headers, payload: { title: 'PCA analysis' } });
  assert.equal(sessionResponse.statusCode, 201);
  assert.equal(sessionResponse.json().id, 'session-1');
  assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/sessions', headers })).json()[0].title, 'PCA analysis');
  await app.close();
});

test('chat is streamed over authenticated SSE and user messages enter history', async () => {
  const app = createApp(dependencies());
  const headers = { authorization: 'Bearer test-token' };
  await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Population study' } });
  await app.inject({ method: 'POST', url: '/api/projects/project-1/sessions', headers, payload: { title: 'PCA analysis' } });
  const response = await app.inject({
    method: 'POST', url: '/api/sessions/session-1/chat',
    headers, payload: { message: 'Run PCA on the registered dataset' }
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'] ?? '', /text\/event-stream/);
  assert.match(response.body, /event: message/);
  assert.match(response.body, /PCA completed\./);
  const history = await app.inject({ method: 'GET', url: '/api/sessions/session-1', headers });
  assert.equal(history.statusCode, 200);
  assert.equal(history.json().messages[0].content, 'Run PCA on the registered dataset');
  await app.close();
});

test('project resources, job actions, memory, skills, evidence, traces, and context controls are exposed', async () => {
  const app = createApp(dependencies());
  const headers = { authorization: 'Bearer test-token' };
  await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Population study' } });
  await app.inject({ method: 'POST', url: '/api/projects/project-1/sessions', headers, payload: { title: 'PCA analysis' } });
  await app.inject({ method: 'POST', url: '/api/sessions/session-1/chat', headers, payload: { message: 'Start PCA' } });

  assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/jobs', headers })).json()[0].id, 'job-1');
  assert.equal((await app.inject({ method: 'GET', url: '/api/jobs/job-1/logs', headers })).body, 'analysis complete');
  assert.equal((await app.inject({ method: 'POST', url: '/api/jobs/job-1/cancel', headers })).json().status, 'cancelled');
  assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/memory', headers })).json().content, 'Use GRCh38.');
  assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/skills', headers })).json()[0].name, 'population-structure');
  assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/evidence', headers })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/sessions/session-1/traces', headers })).statusCode, 200);
  const context = await app.inject({ method: 'GET', url: '/api/projects/project-1/context', headers });
  assert.equal(context.json().state.objective, 'PCA by population');
  const changedContext = await app.inject({ method: 'PUT', url: '/api/projects/project-1/context', headers, payload: { state: { objective: 'PCA and admixture' } } });
  assert.equal(changedContext.json().state.objective, 'PCA and admixture');
  assert.equal((await app.inject({ method: 'POST', url: '/api/sessions/session-1/context', headers, payload: { action: 'compact' } })).json().action, 'compact');
  await app.close();
});

test('dataset registration inspects workspace files and blocks paths outside the project', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'evopilot-api-'));
  try {
    await writeFile(path.join(workspace, 'cohort.vcf'), '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tS1\n');
    const app = createApp(dependencies(workspace));
    const headers = { authorization: 'Bearer test-token' };
    await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Population study' } });
    const response = await app.inject({ method: 'POST', url: '/api/projects/project-1/datasets', headers, payload: { path: 'cohort.vcf' } });
    assert.equal(response.statusCode, 201);
    assert.equal(response.json().name, 'cohort.vcf');
    assert.equal((await app.inject({ method: 'GET', url: '/api/projects/project-1/datasets', headers })).json().length, 1);
    const rejected = await app.inject({ method: 'POST', url: '/api/projects/project-1/datasets', headers, payload: { path: '../outside.vcf' } });
    assert.equal(rejected.statusCode, 400);
    await app.close();
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('artifact previews are bounded to the project workspace and use safe headers', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'evopilot-api-'));
  try {
    await writeFile(path.join(workspace, 'summary.md'), '# Real result\n');
    const app = createApp(dependencies(workspace, 'summary.md'));
    const headers = { authorization: 'Bearer test-token' };
    const preview = await app.inject({ method: 'GET', url: '/api/artifacts/artifact-1/content', headers });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.body, '# Real result\n');
    assert.equal(preview.headers['x-content-type-options'], 'nosniff');
    assert.match(String(preview.headers['content-security-policy']), /sandbox/);
    await app.close();

    const outside = createApp(dependencies(workspace, '../outside.svg'));
    const rejected = await outside.inject({ method: 'GET', url: '/api/artifacts/artifact-1/content', headers });
    assert.equal(rejected.statusCode, 403);
    await outside.close();
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('project event SSE replays persisted events and requires bearer authorization', async () => {
  const app = createApp(dependencies());
  const headers = { authorization: 'Bearer test-token' };
  await app.inject({ method: 'POST', url: '/api/projects', headers, payload: { name: 'Population study' } });
  await app.inject({ method: 'POST', url: '/api/projects/project-1/sessions', headers, payload: { title: 'PCA analysis' } });
  await app.inject({ method: 'POST', url: '/api/sessions/session-1/chat', headers, payload: { message: 'Persist this message' } });
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}/api/projects/project-1/events?after=0`;
    const denied = await fetch(baseUrl);
    assert.equal(denied.status, 401);
    const controller = new AbortController();
    const response = await fetch(baseUrl, { headers, signal: controller.signal });
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = response.body!.getReader();
    const firstEvent = await reader.read();
    const payload = new TextDecoder().decode(firstEvent.value);
    assert.match(payload, /event: project/);
    assert.match(payload, /Persist this message/);
    await reader.cancel();
  } finally { await app.close(); }
});
