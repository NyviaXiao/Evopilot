export type JobStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
export interface Project { id: string; name: string; workspace: string; createdAt: string }
export interface Session { id: string; projectId: string; title: string; conversationId?: string; createdAt: string }
export interface ExecutionIdentity {capturedAt:string;inputs:Array<{path:string;companions:Array<{path:string;sizeBytes:number;sha256:string}>}>;scripts:Array<{path:string;sha256:string}>;command:{path:string;sha256:string};environmentHash:string}
export interface ExecutionSpec { projectId: string; sessionId?: string; command: string; args: string[]; cwd?: string; cpus: number; memoryMb?: number; idempotencyKey: string; outputs?: string[]; inputs?: string[]; parameters?: Record<string,unknown>;environment?:Record<string,string>;approvalId?:string;executionIdentity?:ExecutionIdentity;nativeContext?:{conversationId:string;toolTaskId:string;researchRef?:string} }
export type ApprovalStatus='pending'|'approved'|'rejected';
export interface ApprovalRequest {id:string;projectId:string;sessionId?:string;operationHash:string;operation:ExecutionSpec;reason:string;status:ApprovalStatus;createdAt:string;resolvedAt?:string;resolutionNote?:string}
export interface Job { id: string; projectId: string; sessionId?: string; status: JobStatus; spec: ExecutionSpec; pid?: number; createdAt: string; finishedAt?: string; exitCode?: number | null; logPath: string; receiptPath: string; error?: string }
export interface Dataset { id: string; projectId: string; path: string; name: string; version: string; metadata: Record<string,unknown> }
export interface Artifact { id: string; projectId: string; jobId?: string; path: string; name: string; sha256: string; validation: string; provenance: Record<string,unknown> }
export interface Evidence { id: string; projectId: string; title: string; url: string; doi?: string; abstract?: string; source: string; sourceId: string;authors?:string;published?:string;location?:string;metadata?:Record<string,unknown> }
export interface AgentEvent { id: number; projectId: string; sessionId?: string; type: string; data: unknown; createdAt: string }
export interface AgentServices {
 workspace(projectId: string): string;
 inspectDataset(projectId: string,path: string): Promise<unknown>;
 inspectEnvironment(): Promise<unknown>;
 submitJob(spec: ExecutionSpec): Promise<Job>;
 getJob(id: string): Job;
 getJobLogs(id: string): Promise<string>;
 cancelJob(id: string,approvalId?:string): Promise<Job>;
 listArtifacts(projectId: string): Artifact[];
 inspectArtifact(id: string): Promise<unknown>;
 validateResult(projectId: string,path: string): Promise<unknown>;
 searchPapers(projectId: string,query: string): Promise<unknown>;
 readPaper(projectId: string,id: string,selection?:{section?:string;referenceId?:string}): Promise<unknown>;
 emit(projectId: string,sessionId: string|undefined,type: string,data: unknown): void;
}
