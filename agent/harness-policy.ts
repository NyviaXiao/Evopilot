import type { Dataset, Evidence } from '../contracts/index.ts';

export type HarnessCapability = 'skills' | 'memory' | 'scientific' | 'execution' | 'literature' | 'coding';

export interface ResourceCatalog {
 datasets(projectId: string): Dataset[];
 evidence(projectId: string): Evidence[];
}

export type ContextPolicy = {
 history: 'main' | 'fresh' | 'selective' | 'fork';
 memory: 'none' | 'relevant';
 memoryScopes: string[];
 resourceRefs: string[];
 resourceAccess: 'project' | 'explicit';
 capabilities: HarnessCapability[];
 readOnly?: boolean;
};

export type ConversationBinding = {
 projectId: string;
 sessionId: string;
 parentConversationId?: string;
 task?: string;
 policy: ContextPolicy;
};

export const MAIN_CONTEXT_POLICY: ContextPolicy = {
 history: 'main', memory: 'relevant', memoryScopes: ['project'],
 resourceRefs: [], resourceAccess: 'project',
 capabilities: ['skills', 'memory', 'scientific', 'execution', 'literature', 'coding'],
};
