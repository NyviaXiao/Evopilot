import type { Context } from '@earendil-works/chord/context';
import { defineDoc, type ConversationId, type Harness, type JsonObject } from '@earendil-works/pi-durable';

export type SubagentMode = 'foreground' | 'parallel' | 'background';
export type SubagentContextMode = 'fresh' | 'selective' | 'fork';

export interface SubagentProfile {
  name: string;
  description: string;
  instructions: string;
  capabilities: readonly ('skills' | 'memory' | 'scientific' | 'execution' | 'literature' | 'coding')[];
  contextMode: SubagentContextMode;
  readOnly?: boolean;
  maxConcurrent?: number;
  outputFields: readonly string[];
}

export type SubagentRecord = {
  conversationId: string;
  requestId?: string;
  profile: string;
  task: string;
  mode: SubagentMode;
  contextMode: SubagentContextMode;
  status: 'starting' | 'queued' | 'running' | 'succeeded' | 'failed';
  submissionId?: string;
  createdAt: number;
  contextRefs: string[];
  answer?: string;
  result?: JsonObject;
  error?: string;
};

export type SubagentDocument = {
  children: SubagentRecord[];
};

export const DEFAULT_SUBAGENT_PROFILES: readonly SubagentProfile[] = [
  {
    name: 'literature',
    description: 'Search and compare research papers and methods.',
    instructions: 'Focus on literature search, study design, and method comparison. Cite claims to paper records or source locations.',
    capabilities: ['skills', 'memory', 'literature'],
    contextMode: 'selective',
    outputFields: ['findings', 'evidence_refs', 'recommendations', 'uncertainties'],
  },
  {
    name: 'analysis',
    description: 'Inspect data, write reproducible analysis code, and debug results.',
    instructions: 'Focus on independent analysis, reproducible code, data inspection, and debugging. Describe checks and uncertainty.',
    capabilities: ['skills', 'memory', 'scientific', 'execution', 'coding'],
    contextMode: 'selective',
    outputFields: ['findings', 'artifact_refs', 'methodological_issues', 'recommendations', 'uncertainties'],
  },
  {
    name: 'reviewer',
    description: 'Review scientific reasoning, data suitability, and result validation.',
    instructions: 'Independently review scientific reasoning, data suitability, and validation. Identify unsupported claims and limitations.',
    capabilities: ['skills', 'memory', 'scientific', 'literature'],
    contextMode: 'selective',
    readOnly: true,
    outputFields: ['findings', 'evidence_refs', 'methodological_issues', 'recommendations', 'uncertainties'],
  },
];

export const SubagentsDoc = defineDoc<SubagentDocument>({
  kind: 'evopilot.subagents',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ children: [] }),
  checkpointWhen: () => true,
});

export function selectSubagentResearchState(state: JsonObject, mode: SubagentContextMode): JsonObject {
  const required = ['objective', 'scientific_constraints', 'confirmed_parameters'];
  const selective = ['research_decisions', 'dataset_refs', 'evidence_refs', 'artifact_refs', 'active_job_refs', 'deliverables', 'acceptance', 'remaining_questions'];
  const fields = mode === 'fresh' ? required : [...required, ...selective];
  return Object.fromEntries(fields.filter((field) => field in state).map((field) => [field, state[field]]));
}

export function profileMap(profiles: readonly SubagentProfile[]): Map<string, SubagentProfile> {
  return new Map(profiles.map((profile) => [profile.name, profile]));
}

export async function readSubagents(harness: Harness, conversationId: ConversationId, context: Context): Promise<SubagentRecord[]> {
  return [...((await harness.snapshot(SubagentsDoc, conversationId, context))?.children ?? [])];
}
