import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkMarkdown, openMemoryStore } from '../agent/memory.ts';

test('memory indexing chunks Markdown with source line ranges and overlap', () => {
 const content = ['# Decisions', '第一段记录群体遗传分析流程。', '第二段保留 PCA 参数和版本。'].join('\n');
 const chunks = chunkMarkdown(content, { maxChars: 25, overlapChars: 8 });

 assert.ok(chunks.length > 1);
 assert.deepEqual(chunks.slice(0, 2).map(({ startLine, endLine }) => [startLine, endLine]), [[1, 2], [2, 3]]);
 const overlap = Array.from(chunks[0]!.text).slice(-8).join('');
 assert.ok(chunks[1]!.text.startsWith(overlap));
});

test('memory search incrementally updates and deletes FTS rows while keeping scope and provenance', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-index-'));
 const store = await openMemoryStore(workspace);
 try {
  await store.upsert({
   id: 'research/decision',
   scope: 'project',
   content: '古人类渗入分析使用 Sprime，并保留 GRCh38 版本记录。',
   source: { sessionId: 'session-a', origin: 'agent', supersedesKey: 'introgression-method' },
  });
  await store.upsert({ id: 'user/preference', scope: 'user', content: '喜欢用 PCA 检查群体结构。' });

  const projectHits = await store.search('古人类渗入 Sprime', { scopes: ['project'] });
  assert.equal(projectHits.length, 1);
  assert.equal(projectHits[0]!.path, 'memory/project/research/decision.md');
  assert.equal(projectHits[0]!.source.sessionId, 'session-a');
  assert.equal(projectHits[0]!.mode, 'keyword');
  assert.deepEqual(await store.search('群体结构', { scopes: ['project'] }), []);

  await store.upsert({ id: 'research/decision', scope: 'project', content: '新方法改用 DATES。' });
  assert.deepEqual(await store.search('Sprime', { scopes: ['project'] }), []);
  assert.equal((await store.search('DATES', { scopes: ['project'] })).length, 1);

  await store.delete('research/decision', 'project');
  assert.deepEqual(await store.search('DATES', { scopes: ['project'] }), []);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('memory source sync indexes root MEMORY.md and removes deleted files', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-files-'));
 const store = await openMemoryStore(workspace);
 try {
  await mkdir(join(workspace, 'memory', 'methods'), { recursive: true });
  await writeFile(join(workspace, 'MEMORY.md'), 'Project uses biallelic variants.\n', 'utf8');
  await writeFile(join(workspace, 'memory', 'methods', 'pca.md'), 'LD pruning precedes PCA.\n', 'utf8');
  await store.sync();
  assert.equal((await store.search('biallelic', { scopes: ['project'] })).length, 1);
  assert.equal((await store.search('pruning', { scopes: ['project'] })).length, 1);

  await rm(join(workspace, 'MEMORY.md'));
  await store.sync();
  assert.deepEqual(await store.search('biallelic', { scopes: ['project'] }), []);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('configured embedding provider enables hybrid recall from real vectors', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-hybrid-'));
 const embed = { id: 'test-v1', embed: async (text: string) => text.toLowerCase().includes('ancient') ? [1, 0] : [0, 1] };
 const store = await openMemoryStore(workspace, { embed });
 try {
  await store.upsert({ id: 'methods/admixture', scope: 'project', content: 'Ancient DNA admixture dates.' });
  const hits = await store.search('old population mixture timing', { scopes: ['project'] });
  assert.equal(hits[0]!.mode, 'hybrid');
  assert.equal(hits[0]!.path, 'memory/project/methods/admixture.md');
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
 }
});

test('memory provenance survives an index rebuild in authoritative Markdown frontmatter', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-provenance-'));
 const first = await openMemoryStore(workspace);
 await first.upsert({
  id: 'methods/source-trace', scope: 'project', content: 'This study uses phased haplotypes.',
  source: { origin: 'agent', sessionId: 'session-42', supersedesKey: 'old-method' },
 });
 await first.close();

 const markdown = await readFile(join(workspace, 'memory', 'project', 'methods', 'source-trace.md'), 'utf8');
 assert.match(markdown, /sessionId: session-42/);
 const rebuilt = await openMemoryStore(workspace);
 try {
  const hits = await rebuilt.search('phased haplotypes');
  assert.equal(hits[0]!.source.origin, 'agent');
  assert.equal(hits[0]!.source.sessionId, 'session-42');
  assert.equal(hits[0]!.source.supersedesKey, 'old-method');
 } finally {
  await rebuilt.close();
  await rm(workspace, { recursive: true });
 }
});

test('memory upsert rejects an existing directory junction outside the workspace', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-boundary-'));
 const outside = await mkdtemp(join(tmpdir(), 'evopilot-memory-outside-'));
 const store = await openMemoryStore(workspace);
 try {
  const project = join(workspace, 'memory', 'project');
  await mkdir(project, { recursive: true });
  const { symlink } = await import('node:fs/promises');
  await symlink(outside, join(project, 'escape'), 'junction');
  await assert.rejects(store.upsert({ id: 'escape/note', content: 'must stay local' }), /symbolic links|workspace/);
  assert.deepEqual(await (await import('node:fs/promises')).readdir(outside), []);
 } finally {
  await store.close();
  await rm(workspace, { recursive: true });
  await rm(outside, { recursive: true });
 }
});
