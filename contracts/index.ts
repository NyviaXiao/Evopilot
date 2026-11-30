export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
export interface Project { id: string; name: string; workspace: string; createdAt: string }
export interface Session { id: string; projectId: string; title: string; conversationId?: string; createdAt: string }
export interface ExecutionSpec { projectId: string; sessionId?: string; command: string; args: string[]; cwd?: string; cpus: number; memoryMb?: number; idempotencyKey: string; outputs?: string[]; inputs?: string[]; parameters?: Record<string,unknown> }
export interface Job { id: string; projectId: string; sessionId?: string; status: JobStatus; spec: ExecutionSpec; pid?: number; createdAt: string; finishedAt?: string; exitCode?: number | null; logPath: string; receiptPath: string; error?: string }
export interface Dataset { id: string; projectId: string; path: string; name: string; version: string; metadata: Record<string,unknown> }
export interface Artifact { id: string; projectId: string; jobId?: string; path: string; name: string; sha256: string; validation: string; provenance: Record<string,unknown> }
export interface Evidence { id: string; projectId: string; title: string; url: string; doi?: string; abstract?: string; source: string; sourceId: string }
export interface AgentEvent { id: number; projectId: string; sessionId?: string; type: string; data: unknown; createdAt: string }
export interface AgentServices {
 workspace(projectId: string): string;
 inspectDataset(projectId: string,path: string): Promise<unknown>;
 inspectEnvironment(): Promise<unknown>;
 submitJob(spec: ExecutionSpec): Promise<Job>;
 getJob(id: string): Job;
 getJobLogs(id: string): Promise<string>;
 cancelJob(id: string): Promise<Job>;
 listArtifacts(projectId: string): Artifact[];
 inspectArtifact(id: string): Promise<unknown>;
 validateResult(projectId: string,path: string): Promise<unknown>;
 searchPapers(projectId: string,query: string): Promise<unknown>;
 readPaper(projectId: string,id: string): Promise<unknown>;
 emit(projectId: string,sessionId: string|undefined,type: string,data: unknown): void;
}
