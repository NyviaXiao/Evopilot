import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMemoryStore } from '../agent/memory.ts';

test('keyword search returns short scientific terms and mixed Chinese-English queries', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-terms-'));
 const store = await openMemoryStore(workspace);
 try {
  const samples = [
   ['methods/ld', 'LD pruning is performed before PCA.'],
   ['methods/qc', 'QC removes variants with excessive missingness.'],
   ['methods/k8', 'K8 identifies the best-supported admixture model.'],
   ['methods/population', '柬埔寨群体的遗传结构使用 BMM 模型分析。'],
   ['methods/introgression', '古人类渗入分析使用 Sprime 和 DATES。'],
  ] as const;
  for (const [id, content] of samples) await store.upsert({ id, content });

  for (const [query, id] of [['LD', 'methods/ld'], ['QC', 'methods/qc'], ['K8', 'methods/k8'], ['群体', 'methods/population'], ['渗入', 'methods/introgression']] as const) {
   const hits = await store.search(query);
   assert.equal(hits[0]?.id, id, `${query} should return its real matching memory first`);
  }
  assert.equal((await store.search('BMM 模型'))[0]?.id, 'methods/population');
  assert.equal((await store.search('我们之前在柬埔寨群体中进行混合模型分析使用了什么方法'))[0]?.id, 'methods/population');
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('strict candidates stay ahead of relaxed candidates and unrelated queries stay empty', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-rank-'));
 const store = await openMemoryStore(workspace);
 try {
  await store.upsert({ id: 'methods/exact', content: 'Cambodian admixture model analysis uses BMM.' });
  await store.upsert({ id: 'methods/related', content: 'Cambodian model analysis uses BMM.' });
  await store.upsert({ id: 'methods/unrelated', content: 'LD pruning precedes PCA in a different cohort.' });

  const hits = await store.search('Cambodian admixture model analysis uses BMM');
  assert.equal(hits[0]?.id, 'methods/exact');
  assert.ok(hits.some((hit) => hit.id === 'methods/related'));
  assert.deepEqual(await store.search('completely unrelated astronomy'), []);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('keyword and hybrid retrieval respect scopes and merge FTS and LIKE hits by stable chunk id', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-scope-'));
 const embed = { id: 'fixture-v1', embed: async (text: string) => text.includes('semantic') ? [1, 0] : [0, 1] };
 const store = await openMemoryStore(workspace, { embed });
 try {
  await store.upsert({ id: 'methods/mixed', scope: 'project', content: 'BMM model QC uses LD pruning.' });
  await store.upsert({ id: 'methods/other', scope: 'user', content: 'QC settings for another project.' });

  const keyword = await store.search('QC', { scopes: ['project'] });
  assert.equal(keyword[0]?.id, 'methods/mixed');
  assert.equal(keyword[0]?.mode, 'hybrid');
  assert.equal((await store.search('QC', { scopes: ['user'] }))[0]?.id, 'methods/other');
  assert.deepEqual(await store.search('QC', { scopes: [] }), []);
  const merged = await store.search('BMM QC', { scopes: ['project'] });
  assert.equal(merged.length, 1, 'a chunk hit by both FTS and LIKE is merged once');
  assert.equal(merged[0]?.id, 'methods/mixed');
  const hybrid = await store.search('semantic-only', { scopes: ['project'] });
  assert.equal(hybrid[0]?.id, 'methods/mixed');
  assert.equal(hybrid[0]?.mode, 'hybrid');
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('curation reads stable ids, makes repeated saves idempotent, preserves explicit correction history, and deletes', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-curation-'));
 const store = await openMemoryStore(workspace);
 try {
  await assert.rejects(store.update({ id: 'methods/missing', content: 'A mistaken update must not create a new fact.' }), /not found/);
  await store.upsert({ id: 'methods/cutoff', scope: 'project', content: 'Current score cutoff: 150000.', source: { origin: 'agent', sessionId: 'session-old' } });
  const first = await store.get('methods/cutoff', 'project');
  assert.equal(first?.id, 'methods/cutoff');
  assert.equal(first?.source.sessionId, 'session-old');
  const originalMarkdown = await readFile(join(workspace, 'memory', 'project', 'methods', 'cutoff.md'), 'utf8');

  await store.upsert({ id: 'methods/cutoff', scope: 'project', content: 'Current score cutoff: 150000.', source: { origin: 'agent', sessionId: 'session-old' } });
  assert.equal(await readFile(join(workspace, 'memory', 'project', 'methods', 'cutoff.md'), 'utf8'), originalMarkdown);

  await store.update({ id: 'methods/cutoff', scope: 'project', content: 'Current score cutoff: 160000.', source: { origin: 'agent', sessionId: 'session-new' } });
  assert.equal((await store.get('methods/cutoff', 'project'))?.content, 'Current score cutoff: 160000.');
  assert.deepEqual(await store.search('150000', { scopes: ['project'] }), [], 'historical values do not enter ordinary retrieval');
  const current = await store.get('methods/cutoff', 'project');
  assert.ok(current?.source.supersedesKey);
  assert.equal((await store.get(current.source.supersedesKey, 'project'))?.content, 'Current score cutoff: 150000.');

  await store.delete('methods/cutoff', 'project');
  assert.equal(await store.get('methods/cutoff', 'project'), null);
  assert.deepEqual(await store.search('160000', { scopes: ['project'] }), []);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('incremental indexing reuses unchanged chunk vectors and query embeddings until model identity changes', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-vectors-'));
 let firstCalls = 0;
 let secondCalls = 0;
 const firstProvider = { id: 'fixture-v1', embed: async (_text: string) => { firstCalls++; return [1, 0]; } };
 const first = await openMemoryStore(workspace, { embed: firstProvider, chunkChars: 90, overlapChars: 0 });
 const sectionA = `LD pruning first section ${'A'.repeat(50)}.`;
 const sectionB = `QC second section ${'B'.repeat(50)}.`;
 try {
  await first.upsert({ id: 'methods/sections', content: `${sectionA}\n${sectionB}` });
  const indexedCalls = firstCalls;
  assert.ok(indexedCalls >= 2);
  await first.upsert({ id: 'methods/copy', content: `${sectionA}\n${sectionB}` });
  assert.equal(firstCalls, indexedCalls, 'the same chunk vector is reused across memory files');
  await first.upsert({ id: 'methods/sections', content: `${sectionA}\n${sectionB}` });
  assert.equal(firstCalls, indexedCalls);
  await first.search('semantic query');
  const afterFirstQuery = firstCalls;
  await first.search('semantic query');
  assert.equal(firstCalls, afterFirstQuery);

  await first.upsert({ id: 'methods/sections', content: `${sectionA}\nQC revised section ${'C'.repeat(50)}.` });
  assert.equal(firstCalls, afterFirstQuery + 1, 'only the changed chunk should be embedded');
 } finally {
  await first.close();
 }

 const second = await openMemoryStore(workspace, { embed: { id: 'fixture-v2', embed: async (_text: string) => { secondCalls++; return [0, 1]; } }, chunkChars: 90, overlapChars: 0 });
 try {
  await second.search('QC revised');
  assert.ok(secondCalls >= 2, 'a new embedding model must rebuild vectors for all chunks');
 } finally {
  await second.close();
  await rm(workspace, { recursive: true });
 }
});

test('embedding indexing keeps concurrent requests bounded', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-concurrency-'));
 let active = 0;
 let maximum = 0;
 const store = await openMemoryStore(workspace, {
  embed: {
   id: 'fixture-concurrency-v1',
   async embed() {
    active++;
    maximum = Math.max(maximum, active);
    await Promise.resolve();
    active--;
    return [1, 0];
   },
  },
  chunkChars: 32,
  overlapChars: 0,
 });
 try {
  const content = Array.from({ length: 12 }, (_, index) => `Chunk ${index} ${'x'.repeat(24)}.`).join('\n');
  await store.upsert({ id: 'methods/concurrency', content });
  assert.ok(maximum > 1);
  assert.ok(maximum <= 4);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('legacy appended and manually authored Markdown items can be read, updated, and deleted by returned id', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-legacy-'));
 const store = await openMemoryStore(workspace);
 try {
  await store.append('The legacy project reference is GRCh38.');
  const legacy = await store.search('GRCh38');
  assert.equal(legacy[0]?.id, 'memory/MEMORY.md');
  assert.match((await store.get(legacy[0]!.id, 'project'))?.content ?? '', /GRCh38/);

  const manualPath = join(workspace, 'memory', 'project-notes.md');
  await mkdir(join(workspace, 'memory'), { recursive: true });
  await writeFile(manualPath, 'QC used a 0.02 missingness limit.\n', 'utf8');
  await store.sync();
  const manual = await store.search('missingness');
  assert.equal(manual[0]?.id, 'memory/project-notes.md');
  await store.update({ id: manual[0]!.id, scope: 'project', content: 'QC uses a 0.01 missingness limit.' });
  assert.match((await store.get(manual[0]!.id, 'project'))?.content ?? '', /0\.01/);
  await store.delete(manual[0]!.id, 'project');
  assert.equal(await store.get(manual[0]!.id, 'project'), null);

  await mkdir(join(workspace, 'memory', 'user'), { recursive: true });
  await writeFile(join(workspace, 'memory', 'user', 'preference.md'), 'User-wide preference: keep method explanations concise.\n', 'utf8');
  await store.sync();
  assert.equal((await store.search('concise', { scopes: ['user'] }))[0]?.id, 'preference');
  assert.equal(await store.get('preference', 'project'), null);
  await assert.rejects(store.upsert({ id: 'memory/user/leak.md', scope: 'project', content: 'Must not be written into another scope.' }), /scope/);

  await writeFile(join(workspace, 'USER.md'), '---\nevopilot:\n  scope: user\n  source:\n    origin: owner\n---\n\nUse user scope for this preference.\n', 'utf8');
  await store.sync();
  const userRootHit = await store.search('preference', { scopes: ['user'] });
  assert.equal(userRootHit[0]?.id, 'USER.md');
  await store.update({ id: 'USER.md', scope: 'user', content: 'Updated user-scope preference.' });
  assert.equal((await store.get('USER.md', 'user'))?.content, 'Updated user-scope preference.');
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('LIKE search treats underscore as a literal query character', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-core-memory-wildcard-'));
 const store = await openMemoryStore(workspace);
 try {
  await store.upsert({ id: 'methods/literal', content: 'The K8_ marker is literal.' });
  await store.upsert({ id: 'methods/wildcard', content: 'The K8X marker is a different value.' });
  const hits = await store.search('_');
  assert.deepEqual(hits.map((hit) => hit.id), ['methods/literal']);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});
