import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { AgentEvent, ApprovalRequest, ApprovalStatus, Artifact, Dataset, Evidence, ExecutionSpec, Job, JobStatus, Project, Session } from '../contracts/index.ts';
import { createProjectWorkspace } from './workspace.ts';
import { executionIdentityMatches, hashExecutionOperation } from '../execution/identity.ts';

type JobReceipt = {
  status: Extract<JobStatus, 'succeeded' | 'failed' | 'cancelled' | 'unknown'>;
  finishedAt: string;
  exitCode: number | null;
  signal?: string | null;
  error?: string;
};

type JobPaths = { logPath: string; receiptPath: string };

type ProjectRow = { id: string; name: string; workspace: string; created_at: string };
type SessionRow = { id: string; project_id: string; title: string; conversation_id: string | null; created_at: string };
type DatasetRow = { id: string; project_id: string; path: string; name: string; version: string; metadata_json: string };
type ArtifactRow = { id: string; project_id: string; job_id: string | null; path: string; name: string; sha256: string; validation: string; provenance_json: string };
type EvidenceRow = { id: string; project_id: string; title: string; url: string; doi: string | null; abstract: string | null; source: string; source_id: string; metadata_json: string };
type EventRow = { id: number; project_id: string; session_id: string | null; type: string; data_json: string; created_at: string };
type JobRow = {
  id: string;
  project_id: string;
  session_id: string | null;
  spec_json: string;
  idempotency_key: string;
  status: JobStatus;
  pid: number | null;
  worker_pid: number | null;
  worker_identity: string | null;
  process_identity: string | null;
  cancel_requested: number;
  created_at: string;
  finished_at: string | null;
  exit_code: number | null;
  log_path: string;
  receipt_path: string;
  error: string | null;
};
type ApprovalRow = {id:string;project_id:string;session_id:string|null;operation_hash:string;operation_json:string;reason:string;status:ApprovalStatus;created_at:string;resolved_at:string|null;resolution_note:string|null;request_key:string;consumed_at:string|null};

export class Registry {
  readonly dataDir: string;
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(path.resolve(dataDir), { recursive: true });
    this.dataDir = realpathSync(dataDir);
    this.db = new DatabaseSync(path.join(this.dataDir, 'evopilot.sqlite'));
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        conversation_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS datasets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        metadata_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        job_id TEXT,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        validation TEXT NOT NULL,
        provenance_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS evidence (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        doi TEXT,
        abstract TEXT,
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        type TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS research_state (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        spec_json TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL,
        pid INTEGER,
        worker_pid INTEGER,
        worker_identity TEXT,
        process_identity TEXT,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        finished_at TEXT,
        exit_code INTEGER,
        log_path TEXT NOT NULL,
        receipt_path TEXT NOT NULL,
        error TEXT,
        UNIQUE(project_id, idempotency_key)
      );
      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        operation_hash TEXT NOT NULL,
        operation_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT,
        resolution_note TEXT,
        request_key TEXT NOT NULL,
        consumed_at TEXT,
        UNIQUE(project_id, request_key)
      );
      CREATE TABLE IF NOT EXISTS outbox (
        event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
        delivered_at TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
    `);
    const jobColumns=this.db.prepare('PRAGMA table_info(jobs)').all() as Array<{name:string}>;
    if(!jobColumns.some((column)=>column.name==='worker_identity'))this.db.exec('ALTER TABLE jobs ADD COLUMN worker_identity TEXT');
    if(!jobColumns.some((column)=>column.name==='process_identity'))this.db.exec('ALTER TABLE jobs ADD COLUMN process_identity TEXT');
    const evidenceColumns=this.db.prepare('PRAGMA table_info(evidence)').all() as Array<{name:string}>;
    if(!evidenceColumns.some((column)=>column.name==='metadata_json'))this.db.exec("ALTER TABLE evidence ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
    const outboxColumns = this.db.prepare('PRAGMA table_info(outbox)').all() as Array<{ name: string }>;
    if (!outboxColumns.some((column) => column.name === 'retry_count')) {
      this.db.exec('ALTER TABLE outbox ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0');
    }
    if (!outboxColumns.some((column) => column.name === 'last_error')) {
      this.db.exec('ALTER TABLE outbox ADD COLUMN last_error TEXT');
    }
  }

  close() {
    this.db.close();
  }

  createProject(name: string): Project {
    const id = randomUUID();
    const workspace = createProjectWorkspace(path.join(this.dataDir, 'workspaces'), id);
    const createdAt = new Date().toISOString();
    this.db.prepare('INSERT INTO projects (id, name, workspace, created_at) VALUES (?, ?, ?, ?)')
      .run(id, name, workspace, createdAt);
    return { id, name, workspace, createdAt };
  }

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY created_at, id').all() as ProjectRow[]).map(mapProject);
  }

  getProject(id: string): Project {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    if (!row) throw new Error(`Project not found: ${id}`);
    return mapProject(row);
  }

  createSession(projectId: string, title: string, conversationId?: string): Session {
    this.getProject(projectId);
    const session: Session = { id: randomUUID(), projectId, title, ...(conversationId === undefined ? {} : { conversationId }), createdAt: new Date().toISOString() };
    this.db.prepare('INSERT INTO sessions (id, project_id, title, conversation_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(session.id, projectId, title, conversationId ?? null, session.createdAt);
    return session;
  }

  listSessions(projectId: string): Session[] {
    return (this.db.prepare('SELECT * FROM sessions WHERE project_id = ? ORDER BY created_at, id').all(projectId) as SessionRow[]).map(mapSession);
  }

  getSession(id: string): Session {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    if (!row) throw new Error(`Session not found: ${id}`);
    return mapSession(row);
  }

  setSessionConversationId(sessionId: string, conversationId: string) {
    this.db.prepare('UPDATE sessions SET conversation_id = ? WHERE id = ?').run(conversationId, sessionId);
  }

  addDataset(input: Omit<Dataset, 'id'>): Dataset {
    const dataset = { ...input, id: randomUUID() };
    this.db.prepare('INSERT INTO datasets (id, project_id, path, name, version, metadata_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(dataset.id, dataset.projectId, dataset.path, dataset.name, dataset.version, JSON.stringify(dataset.metadata));
    return dataset;
  }

  listDatasets(projectId: string): Dataset[] {
    return (this.db.prepare('SELECT * FROM datasets WHERE project_id = ? ORDER BY rowid').all(projectId) as DatasetRow[]).map(mapDataset);
  }

  addArtifact(input: Omit<Artifact, 'id'>): Artifact {
    const artifact = { ...input, id: randomUUID() };
    this.db.prepare('INSERT INTO artifacts (id, project_id, job_id, path, name, sha256, validation, provenance_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(artifact.id, artifact.projectId, artifact.jobId ?? null, artifact.path, artifact.name, artifact.sha256, artifact.validation, JSON.stringify(artifact.provenance));
    return artifact;
  }

  listArtifacts(projectId: string): Artifact[] {
    return (this.db.prepare('SELECT * FROM artifacts WHERE project_id = ? ORDER BY rowid').all(projectId) as ArtifactRow[]).map(mapArtifact);
  }

  getArtifact(id: string): Artifact {
    const row = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as ArtifactRow | undefined;
    if (!row) throw new Error(`Artifact not found: ${id}`);
    return mapArtifact(row);
  }

  addEvidence(input: Omit<Evidence, 'id'>): Evidence {
    const { authors, published, location, metadata = {}, ...evidenceFields } = input;
    const evidence = { ...evidenceFields, ...(authors===undefined?{}:{authors}), ...(published===undefined?{}:{published}), ...(location===undefined?{}:{location}), metadata, id: randomUUID() };
    const metadataJson=JSON.stringify({...metadata,...(authors===undefined?{}:{authors}),...(published===undefined?{}:{published}),...(location===undefined?{}:{location})});
    this.db.prepare('INSERT INTO evidence (id, project_id, title, url, doi, abstract, source, source_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(evidence.id, evidence.projectId, evidence.title, evidence.url, evidence.doi ?? null, evidence.abstract ?? null, evidence.source, evidence.sourceId, metadataJson);
    return evidence;
  }

  listEvidence(projectId: string): Evidence[] {
    return (this.db.prepare('SELECT * FROM evidence WHERE project_id = ? ORDER BY rowid').all(projectId) as EvidenceRow[]).map(mapEvidence);
  }

  appendEvent(projectId: string, sessionId: string | undefined, type: string, data: unknown): AgentEvent {
    if (type === 'chat.message' && data !== null && typeof data === 'object' && 'nativeEntryId' in data) {
      const existing = this.db.prepare("SELECT * FROM events WHERE project_id = ? AND session_id IS ? AND type = ? AND json_extract(data_json, '$.nativeEntryId') = ? LIMIT 1")
        .get(projectId, sessionId ?? null, type, String(data.nativeEntryId)) as EventRow | undefined;
      if (existing) return mapEvent(existing);
    }
    return this.insertEvent(projectId, sessionId, type, data);
  }

  listEvents(projectId: string, afterId = 0): AgentEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE project_id = ? AND id > ? ORDER BY id').all(projectId, afterId) as EventRow[]).map(mapEvent);
  }

  getResearchState(projectId: string): Record<string, unknown> {
    this.getProject(projectId);
    const row = this.db.prepare('SELECT state_json FROM research_state WHERE project_id = ?').get(projectId) as { state_json: string } | undefined;
    return row ? JSON.parse(row.state_json) as Record<string, unknown> : {};
  }

  setResearchState(projectId: string, state: Record<string, unknown>) {
    this.getProject(projectId);
    this.db.prepare(`INSERT INTO research_state (project_id, state_json) VALUES (?, ?)
      ON CONFLICT(project_id) DO UPDATE SET state_json = excluded.state_json`).run(projectId, JSON.stringify(state));
  }

  createJob(spec: ExecutionSpec, paths: JobPaths): { job: Job; created: boolean } {
    const existing = this.findJobByIdempotency(spec.projectId, spec.idempotencyKey);
    if (existing) {
      if (!isDeepStrictEqual(existing.spec, spec)) throw new Error(`Idempotency key reused with a different execution spec: ${spec.idempotencyKey}`);
      return { job: existing, created: false };
    }
    this.getProject(spec.projectId);
    if (spec.sessionId) {
      const session = this.getSession(spec.sessionId);
      if (session.projectId !== spec.projectId) throw new Error(`Session ${session.id} belongs to a different project`);
    }
    const id = stableJobId(spec.projectId, spec.idempotencyKey);
    const createdAt = new Date().toISOString();
    this.db.prepare(`INSERT INTO jobs (id, project_id, session_id, spec_json, idempotency_key, status, created_at, log_path, receipt_path)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`).run(id, spec.projectId, spec.sessionId ?? null, JSON.stringify(spec), spec.idempotencyKey, createdAt, paths.logPath, paths.receiptPath);
    return { job: this.getJob(id), created: true };
  }

  findJobByIdempotency(projectId: string, idempotencyKey: string): Job | undefined {
    const row = this.db.prepare('SELECT * FROM jobs WHERE project_id = ? AND idempotency_key = ?').get(projectId, idempotencyKey) as JobRow | undefined;
    return row ? mapJob(row) : undefined;
  }

  getJob(id: string): Job {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
    if (!row) throw new Error(`Job not found: ${id}`);
    return mapJob(row);
  }

  listJobs(projectId: string): Job[] {
    return (this.db.prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at, id').all(projectId) as JobRow[]).map(mapJob);
  }

  listActiveJobs(): Job[] {
    return (this.db.prepare("SELECT * FROM jobs WHERE status IN ('pending', 'running') ORDER BY created_at, id").all() as JobRow[]).map(mapJob);
  }

  getWorkerPid(id: string): number | undefined {
    const row = this.db.prepare('SELECT worker_pid FROM jobs WHERE id = ?').get(id) as { worker_pid: number | null } | undefined;
    return row?.worker_pid ?? undefined;
  }

  getWorkerIdentity(id:string) {
    const row=this.db.prepare('SELECT worker_identity FROM jobs WHERE id = ?').get(id) as {worker_identity:string|null}|undefined;
    return row?.worker_identity??undefined;
  }

  setWorkerPid(id: string, workerPid: number, identity?:string) {
    this.db.prepare('UPDATE jobs SET worker_pid = ?,worker_identity = ? WHERE id = ?').run(workerPid,identity??null,id);
  }

  getProcessIdentity(id:string) {
    const row=this.db.prepare('SELECT process_identity FROM jobs WHERE id = ?').get(id) as {process_identity:string|null}|undefined;
    return row?.process_identity??undefined;
  }

  setJobRunning(id: string, pid: number, identity?:string) {
    this.db.prepare("UPDATE jobs SET status = 'running', pid = ?,process_identity = ? WHERE id = ? AND status = 'pending'").run(pid,identity??null,id);
  }

  setCancelRequested(id: string) {
    this.db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(id);
  }

  isCancelRequested(id: string) {
    const row = this.db.prepare('SELECT cancel_requested FROM jobs WHERE id = ?').get(id) as { cancel_requested: number };
    return row.cancel_requested === 1;
  }

  finishJob(id: string, receipt: JobReceipt) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.getJob(id);
      if (existing.finishedAt) {
        this.db.exec('COMMIT');
        return existing;
      }
      this.db.prepare('UPDATE jobs SET status = ?, finished_at = ?, exit_code = ?, error = ? WHERE id = ?')
        .run(receipt.status, receipt.finishedAt, receipt.exitCode, receipt.error ?? null, id);
      const job = this.getJob(id);
      const event = this.insertEvent(job.projectId, job.sessionId, 'job.completed', {
        jobId: job.id,
        status: receipt.status,
        exitCode: receipt.exitCode,
        signal: receipt.signal ?? null,
        error: receipt.error ?? null,
      });
      this.db.prepare('INSERT INTO outbox (event_id, delivered_at) VALUES (?, NULL)').run(event.id);
      this.db.exec('COMMIT');
      return this.getJob(id);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getPendingOutbox(): AgentEvent[] {
    return (this.db.prepare(`SELECT events.* FROM outbox JOIN events ON events.id = outbox.event_id
      WHERE outbox.delivered_at IS NULL ORDER BY events.id`).all() as EventRow[]).map(mapEvent);
  }

  markOutboxDelivered(eventId: number) {
    this.db.prepare('UPDATE outbox SET delivered_at = ? WHERE event_id = ?').run(new Date().toISOString(), eventId);
  }

  createApprovalRequest(input:{projectId:string;sessionId?:string;operation:ExecutionSpec;reason:string;requestKey:string}):ApprovalRequest {
    this.getProject(input.projectId);
    if(input.sessionId&&this.getSession(input.sessionId).projectId!==input.projectId)throw new Error(`Session ${input.sessionId} belongs to a different project`);
    const {approvalId:_approvalId,...operation}=input.operation;
    const operationHash=hashExecutionOperation(operation);
    const existing=this.db.prepare('SELECT * FROM approvals WHERE project_id = ? AND request_key = ?').get(input.projectId,input.requestKey) as ApprovalRow|undefined;
    if(existing) {
      if(existing.operation_hash!==operationHash)throw new Error(`Approval request key reused for a different operation: ${input.requestKey}`);
      return mapApproval(existing);
    }
    const approval:ApprovalRequest={
      id:randomUUID(),projectId:input.projectId,...(input.sessionId?{sessionId:input.sessionId}:{}),operationHash,operation,reason:input.reason,status:'pending',createdAt:new Date().toISOString(),
    };
    this.db.prepare(`INSERT INTO approvals (id,project_id,session_id,operation_hash,operation_json,reason,status,created_at,request_key)
      VALUES (?,?,?,?,?,?,'pending',?,?)`).run(approval.id,approval.projectId,approval.sessionId??null,approval.operationHash,JSON.stringify(operation),approval.reason,approval.createdAt,input.requestKey);
    return approval;
  }

  getApprovalRequest(id:string):ApprovalRequest|undefined {
    const row=this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as ApprovalRow|undefined;
    return row?mapApproval(row):undefined;
  }

  listApprovalRequests(projectId:string,status?:ApprovalStatus):ApprovalRequest[] {
    const rows=(status
      ?this.db.prepare('SELECT * FROM approvals WHERE project_id = ? AND status = ? ORDER BY created_at,id').all(projectId,status)
      :this.db.prepare('SELECT * FROM approvals WHERE project_id = ? ORDER BY created_at,id').all(projectId)) as ApprovalRow[];
    return rows.map(mapApproval);
  }

  resolveApprovalRequest(id:string,decision:Extract<ApprovalStatus,'approved'|'rejected'>,resolutionNote?:string):ApprovalRequest {
    const current=this.getApprovalRequest(id);
    if(!current)throw new Error(`Approval request not found: ${id}`);
    if(current.status!=='pending') {
      if(current.status===decision)return current;
      throw new Error(`Approval request ${id} was already resolved as ${current.status}`);
    }
    this.db.prepare('UPDATE approvals SET status = ?, resolved_at = ?, resolution_note = ? WHERE id = ? AND status = \'pending\'')
      .run(decision,new Date().toISOString(),resolutionNote??null,id);
    return this.getApprovalRequest(id)!;
  }

  consumeApprovalRequest(id:string,operation:ExecutionSpec):ApprovalRequest {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row=this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as ApprovalRow|undefined;
      if(!row)throw new Error(`Approval request not found: ${id}`);
      const approval=mapApproval(row);
      if(approval.status!=='approved')throw new Error(`Approval request ${id} is not approved`);
      if(approval.projectId!==operation.projectId||approval.operationHash!==hashExecutionOperation(operation))throw new Error(`Approved operation does not match submitted operation: ${id}`);
      if(approval.operation.executionIdentity&&(!operation.executionIdentity||!executionIdentityMatches(approval.operation.executionIdentity,operation.executionIdentity)))throw new Error(`Execution inputs, code, command, or environment changed while approval was pending: ${id}`);
      if(row.consumed_at!==null)throw new Error(`Approval request ${id} has already been used`);
      this.db.prepare('UPDATE approvals SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').run(new Date().toISOString(),id);
      this.db.exec('COMMIT');
      return approval;
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordOutboxFailure(eventId: number, error: string) {
    this.db.prepare('UPDATE outbox SET retry_count = retry_count + 1, last_error = ? WHERE event_id = ? AND delivered_at IS NULL')
      .run(error, eventId);
  }

  markJobUnknown(id: string, reason: string) {
    return this.finishJob(id, { status: 'unknown', finishedAt: new Date().toISOString(), exitCode: null, error: reason });
  }

  private insertEvent(projectId: string, sessionId: string | undefined, type: string, data: unknown): AgentEvent {
    const createdAt = new Date().toISOString();
    const result = this.db.prepare('INSERT INTO events (project_id, session_id, type, data_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, sessionId ?? null, type, JSON.stringify(data), createdAt);
    return { id: Number(result.lastInsertRowid), projectId, ...(sessionId ? { sessionId } : {}), type, data, createdAt };
  }
}

export function stableJobId(projectId: string, idempotencyKey: string) {
  return `job_${createHash('sha256').update(`${projectId}\0${idempotencyKey}`).digest('hex').slice(0, 24)}`;
}

function mapProject(row: ProjectRow): Project {
  return { id: row.id, name: row.name, workspace: row.workspace, createdAt: row.created_at };
}

function mapSession(row: SessionRow): Session {
  return { id: row.id, projectId: row.project_id, title: row.title, ...(row.conversation_id === null ? {} : { conversationId: row.conversation_id }), createdAt: row.created_at };
}

function mapDataset(row: DatasetRow): Dataset {
  return { id: row.id, projectId: row.project_id, path: row.path, name: row.name, version: row.version, metadata: JSON.parse(row.metadata_json) as Record<string, unknown> };
}

function mapArtifact(row: ArtifactRow): Artifact {
  return { id: row.id, projectId: row.project_id, ...(row.job_id === null ? {} : { jobId: row.job_id }), path: row.path, name: row.name, sha256: row.sha256, validation: row.validation, provenance: JSON.parse(row.provenance_json) as Record<string, unknown> };
}

function mapEvidence(row: EvidenceRow): Evidence {
  const storedMetadata=JSON.parse(row.metadata_json) as Record<string,unknown>;
  const {authors,published,location,...metadata}=storedMetadata;
  return { id: row.id, projectId: row.project_id, title: row.title, url: row.url, ...(row.doi === null ? {} : { doi: row.doi }), ...(row.abstract === null ? {} : { abstract: row.abstract }), source: row.source, sourceId: row.source_id,...(typeof authors==='string'?{authors}:{}),...(typeof published==='string'?{published}:{}),...(typeof location==='string'?{location}:{}),metadata };
}

function mapEvent(row: EventRow): AgentEvent {
  return { id: row.id, projectId: row.project_id, ...(row.session_id === null ? {} : { sessionId: row.session_id }), type: row.type, data: JSON.parse(row.data_json), createdAt: row.created_at };
}

function mapApproval(row:ApprovalRow):ApprovalRequest {
 return {id:row.id,projectId:row.project_id,...(row.session_id===null?{}:{sessionId:row.session_id}),operationHash:row.operation_hash,operation:JSON.parse(row.operation_json) as ExecutionSpec,reason:row.reason,status:row.status,createdAt:row.created_at,...(row.resolved_at===null?{}:{resolvedAt:row.resolved_at}),...(row.resolution_note===null?{}:{resolutionNote:row.resolution_note})};
}

function mapJob(row: JobRow): Job {
  return {
    id: row.id,
    projectId: row.project_id,
    ...(row.session_id === null ? {} : { sessionId: row.session_id }),
    status: row.status,
    spec: JSON.parse(row.spec_json) as ExecutionSpec,
    ...(row.pid === null ? {} : { pid: row.pid }),
    createdAt: row.created_at,
    ...(row.finished_at === null ? {} : { finishedAt: row.finished_at, exitCode: row.exit_code }),
    logPath: row.log_path,
    receiptPath: row.receipt_path,
    ...(row.error === null ? {} : { error: row.error }),
  };
}
