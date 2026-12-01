import type { Context } from '@earendil-works/chord/context';
import { defineDoc, type ConversationId, type EntryRecord, type Harness, type JsonObject } from '@earendil-works/pi-durable';

export type ContextLayer = 'hot' | 'warm' | 'retrieved' | 'cold';

export interface ContextSource {
  id: string;
  title: string;
  layer: ContextLayer;
  priority: number;
  content: unknown;
  resourceRef?: string;
}

export interface ContextBudgetInput {
  modelWindowTokens: number;
  messageTokens: number;
  toolTokens: number;
  baseTokens: number;
  reserveTokens: number;
}

export interface ContextProjection extends ContextBudgetInput {
  estimated: true;
  researchBudgetTokens: number;
  selectedTokens: number;
  selected: Array<ContextSource & { estimatedTokens: number }>;
  omitted: Array<Pick<ContextSource, 'id' | 'title' | 'resourceRef'> & { estimatedTokens: number }>;
}

const layerOrder: Record<ContextLayer, number> = { hot: 0, warm: 1, retrieved: 2, cold: 3 };

export function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value).length / 4);
}

export function buildContextProjection(sources: readonly ContextSource[], budget: ContextBudgetInput): ContextProjection {
  const researchBudgetTokens = Math.max(0, budget.modelWindowTokens - budget.messageTokens - budget.toolTokens - budget.baseTokens - budget.reserveTokens);
  const ordered = sources.map((source, index) => ({ source, index, estimatedTokens: estimateTokens(source.content) }))
    .sort((left, right) => layerOrder[left.source.layer] - layerOrder[right.source.layer] || right.source.priority - left.source.priority || left.index - right.index);
  const selected: ContextProjection['selected'] = [];
  const omitted: ContextProjection['omitted'] = [];
  let selectedTokens = 0;
  for (const { source, estimatedTokens } of ordered) {
    if (selectedTokens + estimatedTokens <= researchBudgetTokens) {
      selected.push({ ...source, estimatedTokens });
      selectedTokens += estimatedTokens;
    } else {
      omitted.push({ id: source.id, title: source.title, ...(source.resourceRef ? { resourceRef: source.resourceRef } : {}), estimatedTokens });
    }
  }
  return { ...budget, estimated: true, researchBudgetTokens, selectedTokens, selected, omitted };
}

export function renderContextProjection(projection: ContextProjection): string {
  const selected = projection.selected.map(({ title, content, resourceRef }) => [
    `### ${title}`,
    JSON.stringify(content, null, 2),
    ...(resourceRef ? [`Resource: ${resourceRef}`] : []),
  ].join('\n')).join('\n\n');
  const omitted = projection.omitted.map(({ title, resourceRef, estimatedTokens }) => `- ${title}: ${resourceRef ?? '(no direct resource reference)'} (~${estimatedTokens} estimated tokens)`).join('\n');
  return [
    `Estimated context budget: ${projection.researchBudgetTokens} research tokens (${projection.selectedTokens} selected; model window ${projection.modelWindowTokens}, messages ${projection.messageTokens}, tools ${projection.toolTokens}, base ${projection.baseTokens}, reserve ${projection.reserveTokens}).`,
    selected,
    omitted ? `Additional resources not included in this prompt; retrieve them through their reference or an appropriate tool:\n${omitted}` : '',
  ].filter(Boolean).join('\n\n');
}

export type ResearchStateDocument = {
  state: JsonObject;
  updatedAt: number;
};

export const ResearchStateDoc = defineDoc<ResearchStateDocument>({
  kind: 'evopilot.research-state',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'current',
  initial: () => ({ state: {}, updatedAt: 0 }),
  checkpointWhen: () => true,
});

export async function readResearchState(harness: Harness, conversationId: ConversationId, context: Context): Promise<JsonObject> {
  return (await harness.snapshot(ResearchStateDoc, conversationId, context))?.state ?? {};
}

export async function writeResearchState(harness: Harness, conversationId: ConversationId, state: JsonObject, context: Context): Promise<void> {
  await harness.commit(async (tx) => {
    const document = await tx.doc(ResearchStateDoc, conversationId);
    document.state = state;
    document.updatedAt = Date.now();
  }, context);
}

export function estimateEntryTokens(entries: readonly EntryRecord[]): number {
  return estimateTokens(entries.flatMap((entry) => entry.model ?? []));
}
