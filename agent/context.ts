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
  capacityShortfallTokens: number;
  selected: Array<ContextSource & { estimatedTokens: number }>;
  omitted: Array<Pick<ContextSource, 'id' | 'title' | 'resourceRef'> & { estimatedTokens: number; reason: 'budget' }>;
  omittedInPrompt: string[];
}

const layerOrder: Record<ContextLayer, number> = { hot: 0, warm: 1, retrieved: 2, cold: 3 };

function estimateTextTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const character of text) {
    if (/^[\x00-\x7F]$/.test(character)) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4 + other);
}

/** Approximate JSON/token cost. ASCII averages four characters per token; non-ASCII characters count conservatively. */
export function estimateTokens(value: unknown): number {
  return estimateTextTokens(JSON.stringify(value));
}

function sourceText(source: ContextSource): string {
  return [
    `### ${source.title}`,
    JSON.stringify(source.content, null, 2),
    ...(source.resourceRef ? [`Resource: ${source.resourceRef}`] : []),
  ].join('\n');
}

function renderParts(projection: Pick<ContextProjection, 'researchBudgetTokens' | 'modelWindowTokens' | 'messageTokens' | 'toolTokens' | 'baseTokens' | 'reserveTokens' | 'selected' | 'omitted' | 'omittedInPrompt' | 'capacityShortfallTokens'>): string {
  const selected = projection.selected.map(({ ...source }) => sourceText(source)).join('\n\n');
  const omissions = projection.omittedInPrompt.length
    ? `Additional resources omitted by budget (${projection.omitted.length} total):\n${projection.omittedInPrompt.map((ref) => `- ${ref}`).join('\n')}`
    : projection.omitted.length
      ? `Additional resources omitted by budget (${projection.omitted.length} total); retrieve by URI when needed.`
      : '';
  const capacity = projection.capacityShortfallTokens > 0
    ? `Required HOT context exceeds the available research budget by about ${projection.capacityShortfallTokens} tokens; the required facts and references were retained.`
    : '';
  return [
    `Estimated research-context budget: ${projection.researchBudgetTokens} tokens (window ${projection.modelWindowTokens}; native messages ${projection.messageTokens}; active tools ${projection.toolTokens}; other prompt sections ${projection.baseTokens}; output reserve ${projection.reserveTokens}).`,
    selected,
    omissions,
    capacity,
  ].filter(Boolean).join('\n\n');
}

export function buildContextProjection(sources: readonly ContextSource[], budget: ContextBudgetInput): ContextProjection {
  const researchBudgetTokens = Math.max(0, budget.modelWindowTokens - budget.messageTokens - budget.toolTokens - budget.baseTokens - budget.reserveTokens);
  const ordered = sources.map((source, index) => ({ source, index }))
    .sort((left, right) => layerOrder[left.source.layer] - layerOrder[right.source.layer] || right.source.priority - left.source.priority || left.index - right.index);
  const hot = ordered.filter(({ source }) => source.layer === 'hot');
  const optional = ordered.filter(({ source }) => source.layer !== 'hot');
  const selected = [...hot.map(({ source }) => source), ...optional.map(({ source }) => source)];
  const omitted: ContextProjection['omitted'] = [];
  const makeProjection = (omittedInPrompt: string[], capacityShortfallTokens = 0): ContextProjection => {
    const projected = {
      ...budget,
      estimated: true as const,
      researchBudgetTokens,
      selectedTokens: 0,
      capacityShortfallTokens,
      selected: selected.map((source) => ({ ...source, estimatedTokens: estimateTextTokens(sourceText(source)) })),
      omitted,
      omittedInPrompt,
    };
    projected.selectedTokens = estimateTextTokens(renderParts(projected));
    return projected;
  };

  const omittedNoticeRefs = () => omitted.flatMap(({ resourceRef }) => resourceRef ? [resourceRef] : []);
  while (estimateTextTokens(renderParts(makeProjection(omittedNoticeRefs()))) > researchBudgetTokens && selected.length > hot.length) {
    const source = selected.pop()!;
    omitted.push({ id: source.id, title: source.title, ...(source.resourceRef ? { resourceRef: source.resourceRef } : {}), estimatedTokens: estimateTextTokens(sourceText(source)), reason: 'budget' });
  }

  const omittedRefs = omittedNoticeRefs();
  let shownRefs = omittedRefs;
  let projected = makeProjection(shownRefs);
  while (projected.selectedTokens > researchBudgetTokens && shownRefs.length > 0) {
    shownRefs = shownRefs.slice(0, -1);
    projected = makeProjection(shownRefs);
  }
  if (projected.selectedTokens > researchBudgetTokens) {
    let shortfall = projected.selectedTokens - researchBudgetTokens;
    for (let attempt = 0; attempt < 3; attempt++) {
      projected = makeProjection(shownRefs, shortfall);
      const actualShortfall = projected.selectedTokens - researchBudgetTokens;
      if (actualShortfall === shortfall) break;
      shortfall = actualShortfall;
    }
  }
  return projected;
}

export function renderContextProjection(projection: ContextProjection): string {
  return renderParts(projection);
}

export function estimateMessageTokens(messages: readonly unknown[]): number {
  return estimateTokens(messages) + Math.ceil(messages.length * 2);
}

export type ResearchStateDocument = {
  state: JsonObject;
  updatedAt: number;
  continuity?: {
    task?: string;
    hotKeys: string[];
    resourceRefs: string[];
    sourceEntryIds: string[];
    compactedAt: number;
  };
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
  return estimateMessageTokens(entries.flatMap((entry) => entry.model ?? []));
}
