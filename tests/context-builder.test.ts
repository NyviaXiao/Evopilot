import assert from 'node:assert/strict';
import test from 'node:test';
import { buildContextProjection } from '../agent/context.ts';

test('context projection accounts for rendered overhead and reports mandatory HOT overflow', () => {
  const projection = buildContextProjection([
    { id: 'constraints', title: 'Scientific constraints', layer: 'hot', priority: 100, content: { build: 'GRCh37' } },
    { id: 'state', title: 'Research state', layer: 'hot', priority: 90, content: { objective: 'estimate ancestry' } },
    { id: 'artifact', title: 'Artifact', layer: 'warm', priority: 60, content: { name: 'PCA scores' }, resourceRef: 'artifact://pca-scores' },
    { id: 'memory', title: 'Memory', layer: 'retrieved', priority: 50, content: { note: 'older analysis '.repeat(24) }, resourceRef: 'memory://project/analysis' },
  ], {
    modelWindowTokens: 120,
    messageTokens: 25,
    toolTokens: 20,
    baseTokens: 15,
    reserveTokens: 30,
  });

  assert.deepEqual(projection.selected.map(({ id }) => id), ['constraints', 'state']);
  assert.deepEqual(projection.omitted.map(({ id, resourceRef }) => ({ id, resourceRef })), [
    { id: 'memory', resourceRef: 'memory://project/analysis' },
    { id: 'artifact', resourceRef: 'artifact://pca-scores' },
  ]);
  assert.ok(projection.selectedTokens > projection.researchBudgetTokens);
  assert.equal(projection.capacityShortfallTokens,projection.selectedTokens-projection.researchBudgetTokens);
  assert.equal(projection.researchBudgetTokens, 30);
  assert.deepEqual(projection.selected[0]?.content, { build: 'GRCh37' });
});
