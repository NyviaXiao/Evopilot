import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AgentEvent, AgentServices, Artifact, Dataset, Evidence, ExecutionSpec, Job, Project, Session } from '../contracts/index.ts';
import { resolveWorkspacePath } from '../scientific/workspace.ts';
import {registerTraceApi,type TraceApi} from './trace.ts';
import {registerDeepApi,type DeepApi} from './deep.ts';
import {publicEvent} from './projection.ts';

export interface AppRegistry {
  listProjects(): Project[];
  createProject(name: string): Project;
  getProject(id: string): Project;
  listSessions(projectId: string): Session[];
  createSession(projectId: string, title: string, conversationId?: string): Session;
  getSession(id: string): Session;
  setSessionConversationId(sessionId: string, conversationId: string): void;
  listDatasets(projectId: string): Dataset[];
  listArtifacts(projectId: string): Artifact[];
  getArtifact(id: string): Artifact;
  listEvidence(projectId: string): Evidence[];
  appendEvent(projectId: string, sessionId: string | undefined, type: string, data: unknown): AgentEvent;
  listEvents(projectId: string, afterId?: number): AgentEvent[];
  getResearchState(projectId: string): Record<string, unknown>;
  setResearchState(projectId: string, state: Record<string, unknown>): void;
}

export interface AgentStatus {
  ready: boolean;
  provider?: string;
  model?: string;
  message?: string;
}

export interface AgentRuntime {
  status(): AgentStatus | Promise<AgentStatus>;
  openSession(input: { projectId: string; sessionId: string; conversationId?: string }): Promise<string>;
  runAgent(input: {
    projectId: string;
    sessionId: string;
    conversationId: string;
    prompt: string;
    requestId?:string;
    onEvent(event: { type: string; data: unknown }): void;
  }): Promise<{ requestId: string; answer: string }>;
  contextControl(input: { conversationId: string; action: 'compact' | 'reset' }): Promise<void>;
  listSkills(projectId: string): Promise<Array<{ name: string; description: string; path: string }>>;
  readSkill(projectId: string, name: string): Promise<{ content: string; path: string }>;
  readMemory(projectId: string): Promise<string>;
  saveMemory(projectId: string, content: string): Promise<void> | void;
}

export interface AppServices extends AgentServices {
  listJobs(projectId: string): Job[];
}

export interface AppDependencies {
  trace?:TraceApi;
  deep?:DeepApi;
  apiToken: string;
  registry: AppRegistry;
  services: AppServices;
  agent: AgentRuntime;
}

const projectBody = {
  type: 'object', required: ['name'], additionalProperties: false,
  properties: { name: { type: 'string', minLength: 1, maxLength: 120, pattern: '\\S' } }
};
const sessionBody = {
  type: 'object', additionalProperties: false,
  properties: { title: { type: 'string', minLength: 1, maxLength: 160 } }
};
const chatBody = {
  type: 'object', required: ['message'], additionalProperties: false,
  properties: { message: { type: 'string', minLength: 1, maxLength: 20000 },requestId:{type:'string',minLength:1,maxLength:128} }
};
const memoryBody = {
  type: 'object', required: ['content'], additionalProperties: false,
  properties: { content: { type: 'string', minLength: 1, maxLength: 12000, pattern: '\\S' } }
};
const datasetBody = {
  type: 'object', required: ['path'], additionalProperties: false,
  properties: { path: { type: 'string', minLength: 1, pattern: '\\S' } }
};
const contextControlBody = {
  type: 'object', required: ['action'], additionalProperties: false,
  properties: { action: { type: 'string', enum: ['compact', 'reset'] } }
};
const researchStateBody = {
  type: 'object', required: ['state'], additionalProperties: false,
  properties: { state: { type: 'object', additionalProperties: true } }
};
const jobBody = {
  type: 'object', required: ['command', 'args', 'cpus', 'idempotencyKey'], additionalProperties: false,
  properties: {
    command: { type: 'string', minLength: 1 },
    args: { type: 'array', items: { type: 'string' } },
    cwd: { type: 'string' },
    cpus: { type: 'integer', minimum: 1 },
    memoryMb: { type: 'integer', minimum: 1 },
    idempotencyKey: { type: 'string', minLength: 1 },
    outputs: { type: 'array', items: { type: 'string' } },
    inputs: { type: 'array', items: { type: 'string' } },
    parameters: { type: 'object', additionalProperties: true },
    environment:{type:'object',additionalProperties:{type:'string'}},
    approvalId:{type:'string',minLength:1},
    sessionId: { type: 'string' }
  }
};

export function createApp(dependencies: AppDependencies): FastifyInstance {
  if (!dependencies.apiToken) throw new Error('API_TOKEN is required.');
  const app = Fastify({ logger: false, forceCloseConnections:true, bodyLimit: 1024 * 1024 });

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api')) return;
    if (request.headers.authorization !== `Bearer ${dependencies.apiToken}`) {
      return reply.code(401).send({ error: 'Bearer token required.' });
    }
  });

  app.get('/api/status', async () => ({ agent: await dependencies.agent.status() }));

  app.get('/api/projects', async () => dependencies.registry.listProjects());
  app.post<{ Body: { name: string } }>('/api/projects', { schema: { body: projectBody } }, async (request, reply) => {
    return reply.code(201).send(dependencies.registry.createProject(request.body.name.trim()));
  });

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/sessions', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.registry.listSessions(request.params.projectId);
  });
  app.post<{ Params: { projectId: string }; Body: { title?: string } }>('/api/projects/:projectId/sessions', { schema: { body: sessionBody } }, async (request, reply) => {
    dependencies.registry.getProject(request.params.projectId);
    const title = request.body.title?.trim() || '新研究';
    return reply.code(201).send(dependencies.registry.createSession(request.params.projectId, title));
  });

  app.get<{ Params: { sessionId: string }; Querystring:{cursor?:string} }>('/api/sessions/:sessionId', async (request, reply) => {
    const session = dependencies.registry.getSession(request.params.sessionId);
    if(session.conversationId&&dependencies.deep){const history=await dependencies.deep.history(session.conversationId,request.query.cursor);return {session,project:dependencies.registry.getProject(session.projectId),...history};}
    const events = dependencies.registry.listEvents(session.projectId).filter(event => event.sessionId === session.id);
    const nativeEntries = new Set<string>();
    const messages = events
      .filter(event => event.type === 'chat.message')
      .flatMap(event => {
        const data = event.data as { role: string; content: string; nativeEntryId?: string };
        if (data.nativeEntryId && nativeEntries.has(data.nativeEntryId)) return [];
        if (data.nativeEntryId) nativeEntries.add(data.nativeEntryId);
        return [{ role: data.role, content: data.content, createdAt: event.createdAt }];
      });
    return reply.send({ session, project: dependencies.registry.getProject(session.projectId), messages });
  });

  app.post<{ Params: { sessionId: string }; Body: { message: string;requestId?:string } }>('/api/sessions/:sessionId/chat', { schema: { body: chatBody } }, async (request, reply) => {
    const session = dependencies.registry.getSession(request.params.sessionId);
    const prompt = request.body.message.trim();
    if (!prompt) return reply.code(400).send({ error: 'Message cannot be empty.' });
    const status = await dependencies.agent.status();
    if (!status.ready) return reply.code(503).send({ error: status.message ?? 'No model provider is configured.', agent: status });
    const conversationId = await dependencies.agent.openSession({
      projectId: session.projectId,
      sessionId: session.id,
      conversationId: session.conversationId
    });
    if (session.conversationId !== conversationId) dependencies.registry.setSessionConversationId(session.id, conversationId);
    dependencies.registry.appendEvent(session.projectId, session.id, 'chat.message', { role: 'user', content: prompt });

    const stream = new PassThrough();
    reply.header('content-type', 'text/event-stream; charset=utf-8');
    reply.header('cache-control', 'no-cache, no-transform');
    reply.header('x-accel-buffering', 'no');
    reply.hijack();
    reply.raw.writeHead(200, reply.getHeaders() as Record<string, string>);
    const send = (event: string, data: unknown) => {
      if (!stream.destroyed) stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    stream.pipe(reply.raw);

    let assistantMessageSent = false;
    const nativeMessages = new Set<string>();
    void dependencies.agent.runAgent({
      projectId: session.projectId,
      sessionId: session.id,
      conversationId,
      prompt,
      requestId:request.body.requestId,
      onEvent(event) {
        if (event.type === 'chat.message') {
          const data = event.data as { role?: string; nativeEntryId?: string };
          if (data.role === 'assistant') assistantMessageSent = true;
          if (data.nativeEntryId && nativeMessages.has(data.nativeEntryId)) return;
          if (data.nativeEntryId) nativeMessages.add(data.nativeEntryId);
        }
        send('message', { ...event, projectId: session.projectId, sessionId: session.id });
      }
    }).then(result => {
      if (!assistantMessageSent && result.answer) {
        const event = dependencies.registry.appendEvent(session.projectId, session.id, 'chat.message', { role: 'assistant', content: result.answer });
        send('message', event);
      }
      send('done', { requestId: result.requestId });
      stream.end();
    }, error => {
      const message = error instanceof Error ? error.message.replaceAll(dependencies.apiToken, '[redacted]') : 'Agent run failed.';
      send('error', { message });
      stream.end();
    });
    return reply;
  });

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/datasets', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.registry.listDatasets(request.params.projectId);
  });
  app.post<{ Params: { projectId: string }; Body: { path: string } }>('/api/projects/:projectId/datasets', { schema: { body: datasetBody } }, async (request, reply) => {
    dependencies.registry.getProject(request.params.projectId);
    let datasetPath: string;
    try {
      datasetPath = resolveWorkspacePath(dependencies.services.workspace(request.params.projectId), request.body.path.trim());
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Dataset path is outside the project workspace.' });
    }
    return reply.code(201).send(await dependencies.services.inspectDataset(request.params.projectId, datasetPath));
  });
  app.post<{ Params: { datasetId: string } }>('/api/datasets/:datasetId/inspect', async (request, reply) => {
    const dataset = dependencies.registry.listProjects()
      .flatMap(project => dependencies.registry.listDatasets(project.id))
      .find(item => item.id === request.params.datasetId);
    if (!dataset) return reply.code(404).send({ error: 'Dataset not found.' });
    return dependencies.services.inspectDataset(dataset.projectId, dataset.path);
  });
  app.get('/api/environment', async () => dependencies.services.inspectEnvironment());

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/jobs', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.services.listJobs(request.params.projectId);
  });
  app.post<{ Params: { projectId: string }; Body: Omit<ExecutionSpec, 'projectId'> }>('/api/projects/:projectId/jobs', { schema: { body: jobBody } }, async (request, reply) => {
    dependencies.registry.getProject(request.params.projectId);
    if (request.body.sessionId) {
      const session = dependencies.registry.getSession(request.body.sessionId);
      if (session.projectId !== request.params.projectId) return reply.code(400).send({ error: 'Session belongs to another project.' });
    }
    const spec: ExecutionSpec = { ...request.body, projectId: request.params.projectId };
    return reply.code(202).send(await dependencies.services.submitJob(spec));
  });
  app.get<{ Params: { jobId: string } }>('/api/jobs/:jobId', async request => dependencies.services.getJob(request.params.jobId));
  app.get<{ Params: { jobId: string } }>('/api/jobs/:jobId/logs', async (request, reply) => {
    const logs = await dependencies.services.getJobLogs(request.params.jobId);
    return reply.type('text/plain; charset=utf-8').send(logs);
  });
  app.post<{ Params: { jobId: string } }>('/api/jobs/:jobId/cancel', async request => dependencies.services.cancelJob(request.params.jobId));

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/artifacts', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.services.listArtifacts(request.params.projectId);
  });
  app.get<{ Params: { artifactId: string } }>('/api/artifacts/:artifactId', async request => dependencies.services.inspectArtifact(request.params.artifactId));
  app.get<{ Params: { artifactId: string } }>('/api/artifacts/:artifactId/content', async (request, reply) => {
    const artifact = dependencies.registry.getArtifact(request.params.artifactId);
    let filePath: string;
    try { filePath = resolveWorkspacePath(dependencies.services.workspace(artifact.projectId), artifact.path); }
    catch { return reply.code(403).send({ error: 'Artifact path is outside the project workspace.' }); }
    const extension = path.extname(filePath).toLowerCase();
    const mediaTypes: Record<string, string> = {
      '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
      '.md': 'text/markdown; charset=utf-8', '.markdown': 'text/markdown; charset=utf-8',
      '.tsv': 'text/tab-separated-values; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8', '.r': 'text/plain; charset=utf-8', '.sh': 'text/plain; charset=utf-8'
    };
    const contentType = mediaTypes[extension];
    if (!contentType) return reply.code(415).send({ error: 'This artifact type cannot be previewed.' });
    const maxBytes = contentType.startsWith('image/') ? 4 * 1024 * 1024 : 512 * 1024;
    if ((await stat(filePath)).size > maxBytes) return reply.code(413).send({ error: 'Artifact is too large to preview.' });
    const file = await open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > maxBytes) return reply.code(413).send({ error: 'Artifact is too large to preview.' });
      return reply
        .header('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        .header('x-content-type-options', 'nosniff')
        .type(contentType)
        .send(buffer.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  });
  app.get<{ Params: { artifactId: string } }>('/api/artifacts/:artifactId/download', async (request, reply) => {
    const artifact = dependencies.registry.getArtifact(request.params.artifactId);
    let filePath: string;
    try { filePath = resolveWorkspacePath(dependencies.services.workspace(artifact.projectId), artifact.path); }
    catch { return reply.code(403).send({ error: 'Artifact path is outside the project workspace.' }); }
    const filename = encodeURIComponent(path.basename(filePath));
    return reply
      .header('content-disposition', `attachment; filename="${filename}"`)
      .header('x-content-type-options', 'nosniff')
      .send(createReadStream(filePath));
  });

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/evidence', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.registry.listEvidence(request.params.projectId);
  });
  app.get<{ Params: { projectId: string }; Querystring: { query?: string } }>('/api/projects/:projectId/papers/search', async (request, reply) => {
    dependencies.registry.getProject(request.params.projectId);
    const query = request.query.query?.trim();
    if (!query) return reply.code(400).send({ error: 'A paper search query is required.' });
    return dependencies.services.searchPapers(request.params.projectId, query);
  });
  app.get<{ Params: { projectId: string; paperId: string };Querystring:{section?:string;reference_id?:string} }>('/api/projects/:projectId/papers/:paperId',{schema:{querystring:{type:'object',additionalProperties:false,properties:{section:{type:'string',minLength:1,maxLength:200},reference_id:{type:'string',minLength:1,maxLength:100}}}}},async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.services.readPaper(request.params.projectId, request.params.paperId,{section:request.query.section,referenceId:request.query.reference_id});
  });

  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/skills', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.agent.listSkills(request.params.projectId);
  });
  app.get<{ Params: { projectId: string; name: string } }>('/api/projects/:projectId/skills/:name', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return dependencies.agent.readSkill(request.params.projectId, request.params.name);
  });
  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/memory', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return { content: await dependencies.agent.readMemory(request.params.projectId) };
  });
  app.post<{ Params: { projectId: string }; Body: { content: string } }>('/api/projects/:projectId/memory', { schema: { body: memoryBody } }, async (request, reply) => {
    dependencies.registry.getProject(request.params.projectId);
    await dependencies.agent.saveMemory(request.params.projectId, request.body.content.trim());
    return reply.code(201).send({ content: await dependencies.agent.readMemory(request.params.projectId) });
  });
  app.get<{ Params: { projectId: string } }>('/api/projects/:projectId/context', async request => {
    dependencies.registry.getProject(request.params.projectId);
    return { state: dependencies.registry.getResearchState(request.params.projectId) };
  });
  app.put<{ Params: { projectId: string }; Body: { state: Record<string, unknown> } }>('/api/projects/:projectId/context', { schema: { body: researchStateBody } }, async request => {
    dependencies.registry.getProject(request.params.projectId);
    dependencies.registry.setResearchState(request.params.projectId, request.body.state);
    return { state: request.body.state };
  });
  app.post<{ Params: { sessionId: string }; Body: { action: 'compact' | 'reset' } }>('/api/sessions/:sessionId/context', { schema: { body: contextControlBody } }, async (request, reply) => {
    const session = dependencies.registry.getSession(request.params.sessionId);
    if (!session.conversationId) return reply.code(409).send({ error: 'This session has no saved agent context yet.' });
    await dependencies.agent.contextControl({ conversationId: session.conversationId, action: request.body.action });
    return { action: request.body.action };
  });
  app.get<{ Params: { sessionId: string }; Querystring: { after?: string } }>('/api/sessions/:sessionId/traces', async (request, reply) => {
    const session = dependencies.registry.getSession(request.params.sessionId);
    const afterId = request.query.after === undefined ? undefined : Number(request.query.after);
    if (afterId !== undefined && (!Number.isInteger(afterId) || afterId < 0)) return reply.code(400).send({ error: 'after must be a non-negative event id.' });
    return dependencies.registry.listEvents(session.projectId, afterId).filter(event => event.sessionId === session.id).map(publicEvent);
  });
  app.get<{ Params: { projectId: string }; Querystring: { after?: string } }>('/api/projects/:projectId/events', async (request, reply) => {
    const projectId = request.params.projectId;
    dependencies.registry.getProject(projectId);
    const lastEventHeader = request.headers['last-event-id'];
    const cursorValue = typeof lastEventHeader === 'string' ? lastEventHeader : request.query.after;
    const cursor = cursorValue === undefined ? 0 : Number(cursorValue);
    if (!Number.isInteger(cursor) || cursor < 0) return reply.code(400).send({ error: 'Event cursor must be a non-negative event id.' });

    const stream = new PassThrough();
    reply.header('content-type', 'text/event-stream; charset=utf-8');
    reply.header('cache-control', 'no-cache, no-transform');
    reply.header('x-accel-buffering', 'no');
    reply.hijack();
    reply.raw.writeHead(200, reply.getHeaders() as Record<string, string>);
    stream.pipe(reply.raw);
    let currentId = cursor;
    const nativeMessages = new Set<string>();
    let timer: NodeJS.Timeout;
    const poll = () => {
      try {
        for (const event of dependencies.registry.listEvents(projectId, currentId)) {
          currentId = event.id;
          const nativeEntryId = event.type === 'chat.message' && event.data !== null && typeof event.data === 'object' && 'nativeEntryId' in event.data
            ? String(event.data.nativeEntryId)
            : undefined;
          if (nativeEntryId && nativeMessages.has(nativeEntryId)) continue;
          if (nativeEntryId) nativeMessages.add(nativeEntryId);
          stream.write(`id: ${event.id}\nevent: project\ndata: ${JSON.stringify(publicEvent(event))}\n\n`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message.replaceAll(dependencies.apiToken, '[redacted]') : 'Unable to read project events.';
        stream.write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`);
        stream.end();
        clearInterval(timer);
      }
    };
    timer = setInterval(poll, 750);
    reply.raw.once('close', () => {
      clearInterval(timer);
      stream.destroy();
    });
    poll();
    return reply;
  });

  if(dependencies.deep)registerDeepApi(app,dependencies.registry,dependencies.deep);
  if(dependencies.trace)registerTraceApi(app,dependencies.registry,dependencies.trace);
  return app;
}
