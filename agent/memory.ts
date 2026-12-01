import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

const DEFAULT_CHUNK_CHARS = 1600;
const DEFAULT_OVERLAP_CHARS = 320;

export interface MemoryChunk {
 text: string;
 startLine: number;
 endLine: number;
 hash: string;
}

export interface MemorySource {
 scope?: string;
 sessionId?: string;
 origin?: 'owner' | 'agent' | 'untrusted' | 'system';
 supersedesKey?: string;
}

export interface MemoryHit {
 path: string;
 text: string;
 startLine: number;
 endLine: number;
 scope: string;
 score: number;
 mode: 'keyword' | 'hybrid';
 source: MemorySource & { observedAt: string };
}

export interface MemoryMatch {
 path: string;
 line: string;
}

export interface MemorySearchOptions {
 scopes?: string[];
 limit?: number;
}

export interface MemoryStoreOptions {
 /** A real embedding provider. No vector rows are created when this is omitted. */
 embed?: { id: string; embed: (text: string) => Promise<number[]> };
 chunkChars?: number;
 overlapChars?: number;
}

export interface MemoryStore {
 sync(): Promise<void>;
 search(query: string, options?: MemorySearchOptions): Promise<MemoryHit[]>;
 upsert(input: { id: string; content: string; scope?: string; source?: MemorySource }): Promise<void>;
 append(content: string): Promise<void>;
 delete(id: string, scope?: string): Promise<void>;
 flush(): void;
 close(): Promise<void>;
}

export function chunkMarkdown(text: string, options: { maxChars?: number; overlapChars?: number } = {}): MemoryChunk[] {
 const maxChars = options.maxChars ?? DEFAULT_CHUNK_CHARS;
 const overlapChars = options.overlapChars ?? DEFAULT_OVERLAP_CHARS;
 if (maxChars <= 0 || overlapChars < 0 || overlapChars >= maxChars) throw new Error('Memory chunk size must exceed a non-negative overlap.');

 const characters = Array.from(text);
 const chunks: MemoryChunk[] = [];
 let start = 0;
 while (start < characters.length) {
  let end = Math.min(start + maxChars, characters.length);
  if (end < characters.length) {
   const newline = characters.lastIndexOf('\n', end - 1);
   if (newline > start + Math.floor(maxChars / 2)) end = newline + 1;
  }
  const chunkText = characters.slice(start, end).join('');
  const startLine = characters.slice(0, start).filter((character) => character === '\n').length + 1;
  const endLine = startLine + chunkText.split('\n').length - 1;
  chunks.push({
   text: chunkText,
   startLine,
   endLine,
   hash: createHash('sha256').update(chunkText).digest('hex'),
  });
  if (end === characters.length) break;
  start = Math.max(start + 1, end - overlapChars);
 }
 return chunks;
}

async function memoryFiles(workspace: string): Promise<Array<{ path: string; content: string }>> {
 const root = await realpath(workspace);
 const files: Array<{ path: string; content: string }> = [];
 for (const rootFile of ['MEMORY.md', 'USER.md']) {
  await assertWorkspacePathSafe(root, join(root, rootFile));
  try {
   files.push({ path: rootFile, content: await readFile(join(workspace, rootFile), 'utf8') });
  } catch (error) {
   if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
 }

 async function walk(directory: string): Promise<void> {
  await assertWorkspacePathSafe(root, join(root, directory));
  let entries;
  try {
   entries = await readdir(join(workspace, directory), { withFileTypes: true });
  } catch (error) {
   if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
   throw error;
  }
  for (const entry of entries) {
   const path = join(directory, entry.name);
   if (entry.isDirectory()) await walk(path);
   else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
    await assertWorkspacePathSafe(root, join(root, path));
    files.push({ path, content: await readFile(join(root, path), 'utf8') });
   }
  }
 }

 await walk('memory');
 return files.sort((left, right) => left.path.localeCompare(right.path));
}

function queryTerms(query: string): { fts: string | null; shortTerms: string[] } {
 const terms = query.match(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu) ?? [];
 const ftsTerms: string[] = [];
 const shortTerms: string[] = [];
 for (const term of terms) {
  if (/\p{Script=Han}/u.test(term)) {
   const chars = Array.from(term);
   if (chars.length < 3) shortTerms.push(term);
   else for (let i = 0; i <= chars.length - 3; i++) ftsTerms.push(chars.slice(i, i + 3).join(''));
  } else if (Array.from(term).length < 3) shortTerms.push(term);
  else ftsTerms.push(term);
 }
 const uniqueFts = [...new Set(ftsTerms)];
 const fts = uniqueFts.length ? uniqueFts.map((term) => `"${term.replaceAll('"', '')}"`).join(' AND ') : null;
 return { fts, shortTerms: [...new Set(shortTerms)] };
}

function vectorBlob(vector: number[]): Buffer {
 if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) throw new Error('Embedding provider returned an empty or non-finite vector.');
 return Buffer.from(new Float64Array(vector).buffer);
}

function blobVector(value: Uint8Array): number[] {
 const bytes = Buffer.from(value);
 return Array.from(new Float64Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
}

function cosine(left: number[], right: number[]): number {
 if (left.length !== right.length) throw new Error(`Embedding dimensions differ: ${left.length} and ${right.length}.`);
 let dot = 0;
 let leftNorm = 0;
 let rightNorm = 0;
 for (let i = 0; i < left.length; i++) {
  dot += left[i]! * right[i]!;
  leftNorm += left[i]! * left[i]!;
  rightNorm += right[i]! * right[i]!;
 }
 return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

async function assertWorkspacePathSafe(root: string, path: string): Promise<void> {
 const fromRoot = relative(root, resolve(path));
 if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) throw new Error('Memory files must stay within their workspace.');
 let current = root;
 for (const part of fromRoot.split(sep).filter(Boolean)) {
  current = join(current, part);
  let stats;
  try {
   stats = await lstat(current);
  } catch (error) {
   if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
   throw error;
  }
  if (stats.isSymbolicLink()) throw new Error('Memory paths cannot follow symbolic links.');
  const realPath = await realpath(current);
  const realRelative = relative(root, realPath);
  if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) throw new Error('Memory files must stay within their workspace.');
 }
}

function readMemoryMetadata(content: string): { body: string; scope?: string; source?: MemorySource; observedAt?: string; lineOffset: number } {
 const match = content.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
 if (!match) return { body: content, lineOffset: 0 };
 const metadata: unknown = parseYaml(match[1]!);
 if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return { body: content, lineOffset: 0 };
 const evopilot = (metadata as Record<string, unknown>).evopilot;
 if (!evopilot || typeof evopilot !== 'object' || Array.isArray(evopilot)) return { body: content, lineOffset: 0 };
 const root = evopilot as Record<string, unknown>;
 const sourceValue = root.source;
 const source = sourceValue && typeof sourceValue === 'object' && !Array.isArray(sourceValue)
  ? sourceValue as Record<string, unknown> : {};
 return {
  body: content.slice(match[0].length),
  lineOffset: (match[0].match(/\n/g) ?? []).length,
  ...(typeof root.scope === 'string' ? { scope: root.scope } : {}),
  source: {
   ...(typeof source.origin === 'string' ? { origin: source.origin as MemorySource['origin'] } : {}),
   ...(typeof source.sessionId === 'string' ? { sessionId: source.sessionId } : {}),
   ...(typeof source.supersedesKey === 'string' ? { supersedesKey: source.supersedesKey } : {}),
  },
  ...(typeof root.observedAt === 'string' ? { observedAt: root.observedAt } : {}),
 };
}

function memoryFileWithMetadata(content: string, scope: string, source: MemorySource, observedAt: string): string {
 const frontmatter = stringifyYaml({ evopilot: { scope, source, observedAt } }).trimEnd();
 return `---\n${frontmatter}\n---\n\n${content.trim()}\n`;
}

export async function openMemoryStore(workspace: string, options: MemoryStoreOptions = {}): Promise<MemoryStore> {
 const root = await realpath(workspace);
 const dataDir = join(root, '.evopilot');
 await assertWorkspacePathSafe(root, dataDir);
 await mkdir(dataDir, { recursive: true });
 await assertWorkspacePathSafe(root, dataDir);
 const db = new DatabaseSync(join(dataDir, 'memory.sqlite'));
 db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS memory_sources (
   path TEXT PRIMARY KEY,
   content_hash TEXT NOT NULL,
   scope TEXT NOT NULL,
   origin TEXT NOT NULL,
   session_id TEXT,
   supersedes_key TEXT,
   observed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS memory_chunks (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   source_path TEXT NOT NULL,
   scope TEXT NOT NULL,
   text TEXT NOT NULL,
   start_line INTEGER NOT NULL,
   end_line INTEGER NOT NULL,
   chunk_hash TEXT NOT NULL,
   embedding BLOB
  );
  CREATE TABLE IF NOT EXISTS memory_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS memory_chunks_source ON memory_chunks(source_path);
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(text, tokenize='trigram');
 `);

 if (options.embed) {
  if (!options.embed.id.trim()) throw new Error('Embedding provider requires a stable id.');
  const provider = db.prepare('SELECT value FROM memory_meta WHERE key=?').get('embedding_provider') as { value: string } | undefined;
  if (provider && provider.value !== options.embed.id) db.prepare('UPDATE memory_sources SET content_hash=?').run('');
  db.prepare('INSERT INTO memory_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
   .run('embedding_provider', options.embed.id);
 }

 const findSource = db.prepare('SELECT content_hash, scope, origin, session_id, supersedes_key, observed_at FROM memory_sources WHERE path = ?');
 const deleteChunks = db.prepare('DELETE FROM memory_chunks WHERE source_path = ?');
 const insertSource = db.prepare(`INSERT INTO memory_sources(path, content_hash, scope, origin, session_id, supersedes_key, observed_at)
  VALUES(?, ?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET content_hash=excluded.content_hash, scope=excluded.scope,
  origin=excluded.origin, session_id=excluded.session_id, supersedes_key=excluded.supersedes_key, observed_at=excluded.observed_at`);
 const insertChunk = db.prepare('INSERT INTO memory_chunks(source_path, scope, text, start_line, end_line, chunk_hash, embedding) VALUES(?, ?, ?, ?, ?, ?, ?)');

 async function indexFile(path: string, content: string, previous?: Record<string, unknown>): Promise<void> {
  const metadata = readMemoryMetadata(content);
  const contentHash = createHash('sha256').update(content).digest('hex');
  const storedHash = previous?.content_hash;
  const needsEmbeddings = Boolean(options.embed && (db.prepare('SELECT count(*) AS count FROM memory_chunks WHERE source_path = ? AND embedding IS NULL').get(path) as { count: number }).count);
  if (storedHash === contentHash && !needsEmbeddings) return;
  const source: MemorySource = {
   origin: metadata.source?.origin ?? String(previous?.origin ?? 'owner') as MemorySource['origin'],
   ...(metadata.source?.sessionId ?? (typeof previous?.session_id === 'string' ? previous.session_id : undefined)
    ? { sessionId: metadata.source?.sessionId ?? String(previous?.session_id) } : {}),
   ...(metadata.source?.supersedesKey ?? (typeof previous?.supersedes_key === 'string' ? previous.supersedes_key : undefined)
    ? { supersedesKey: metadata.source?.supersedesKey ?? String(previous?.supersedes_key) } : {}),
  };
  const scope = metadata.scope ?? String(previous?.scope ?? 'project');
  const chunks = chunkMarkdown(metadata.body, options).map((chunk) => ({
   ...chunk,
   startLine: chunk.startLine + metadata.lineOffset,
   endLine: chunk.endLine + metadata.lineOffset,
  }));
  const vectors = options.embed ? await Promise.all(chunks.map(({ text }) => options.embed!.embed(text))) : [];
  const observedAt = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
   for (const row of db.prepare('SELECT id FROM memory_chunks WHERE source_path = ?').all(path) as Array<{ id: number }>) {
    db.prepare('DELETE FROM memory_fts WHERE rowid = ?').run(row.id);
   }
   deleteChunks.run(path);
   insertSource.run(path, contentHash, scope, source.origin ?? 'owner', source.sessionId ?? null, source.supersedesKey ?? null, metadata.observedAt ?? observedAt);
   for (const [index, chunk] of chunks.entries()) {
    const result = insertChunk.run(path, scope, chunk.text, chunk.startLine, chunk.endLine, chunk.hash, vectors[index] ? vectorBlob(vectors[index]!) : null);
    db.prepare('INSERT INTO memory_fts(rowid, text) VALUES(?, ?)').run(Number(result.lastInsertRowid), chunk.text);
   }
   db.exec('COMMIT');
  } catch (error) {
   db.exec('ROLLBACK');
   throw error;
  }
 }

 async function sync(): Promise<void> {
  const files = await memoryFiles(root);
  const seen = new Set(files.map(({ path }) => path.split(sep).join('/')));
  const storedPaths = db.prepare('SELECT path FROM memory_sources').all() as Array<{ path: string }>;
  for (const file of files) {
   const path = file.path.split(sep).join('/');
   await indexFile(path, file.content, findSource.get(path) as Record<string, unknown> | undefined);
  }
  for (const { path } of storedPaths) if (!seen.has(path)) await removeSource(path);
 }

 async function removeSource(path: string): Promise<void> {
  db.exec('BEGIN IMMEDIATE');
  try {
   for (const row of db.prepare('SELECT id FROM memory_chunks WHERE source_path = ?').all(path) as Array<{ id: number }>) {
    db.prepare('DELETE FROM memory_fts WHERE rowid = ?').run(row.id);
   }
   deleteChunks.run(path);
   db.prepare('DELETE FROM memory_sources WHERE path = ?').run(path);
   db.exec('COMMIT');
  } catch (error) {
   db.exec('ROLLBACK');
   throw error;
  }
 }

 async function upsert(input: { id: string; content: string; scope?: string; source?: MemorySource }): Promise<void> {
  const scope = input.scope ?? 'project';
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(scope)) throw new Error(`Invalid memory scope: ${scope}`);
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(input.id) || input.id.split('/').some((part) => part === '.' || part === '..')) {
   throw new Error(`Invalid memory id: ${input.id}`);
  }
  const path = join(root, 'memory', scope, ...input.id.split('/')) + '.md';
  const relativePath = relative(root, path).split(sep).join('/');
  await assertWorkspacePathSafe(root, path);
  await mkdir(dirname(path), { recursive: true });
  await assertWorkspacePathSafe(root, path);
  const previous = findSource.get(relativePath) as Record<string, unknown> | undefined;
  const provenance = input.source ?? {
   ...(typeof previous?.origin === 'string' ? { origin: previous.origin as MemorySource['origin'] } : { origin: 'agent' as const }),
   ...(typeof previous?.session_id === 'string' ? { sessionId: previous.session_id } : {}),
   ...(typeof previous?.supersedes_key === 'string' ? { supersedesKey: previous.supersedes_key } : {}),
  };
  const observedAt = new Date().toISOString();
  const content = memoryFileWithMetadata(input.content, scope, provenance, observedAt);
  await writeFile(path, content, 'utf8');
  await indexFile(relativePath, content, previous);
 }

 async function remove(id: string, scope = 'project'): Promise<void> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(scope) || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(id) || id.split('/').some((part) => part === '.' || part === '..')) {
   throw new Error('Invalid memory scope or id.');
  }
  const path = join(root, 'memory', scope, ...id.split('/')) + '.md';
  const relativePath = relative(root, path).split(sep).join('/');
  await assertWorkspacePathSafe(root, path);
  await rm(path, { force: true });
  await removeSource(relativePath);
 }

 async function append(content: string): Promise<void> {
  const path = join(root, 'memory', 'MEMORY.md');
  await assertWorkspacePathSafe(root, path);
  await mkdir(dirname(path), { recursive: true });
  await assertWorkspacePathSafe(root, path);
  let existing = '';
  try {
   existing = await readFile(path, 'utf8');
  } catch (error) {
   if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const body = readMemoryMetadata(existing).body;
  const next = memoryFileWithMetadata(`${body.trim()}\n\n${content.trim()}`, 'project', { origin: 'untrusted' }, new Date().toISOString());
  await writeFile(path, next, 'utf8');
  await indexFile('memory/MEMORY.md', next);
 }

 async function search(query: string, searchOptions: MemorySearchOptions = {}): Promise<MemoryHit[]> {
  await sync();
  const scopes = searchOptions.scopes ?? ['project'];
  const limit = searchOptions.limit ?? 8;
  const terms = queryTerms(query);
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (scopes.length) {
   where.push(`c.scope IN (${scopes.map(() => '?').join(',')})`);
   params.push(...scopes);
  } else return [];
  let rows: Array<Record<string, unknown>> = [];
  if (terms.fts) {
   const ftsRows = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at, bm25(memory_fts) AS rank
    FROM memory_fts JOIN memory_chunks c ON c.id=memory_fts.rowid JOIN memory_sources s ON s.path=c.source_path
    WHERE memory_fts MATCH ? AND ${where.join(' AND ')} ORDER BY rank LIMIT ?`).all(terms.fts, ...params, limit * 4) as Array<Record<string, unknown>>;
   rows.push(...ftsRows);
  }
  for (const term of terms.shortTerms) {
   const shortRows = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at
    FROM memory_chunks c JOIN memory_sources s ON s.path=c.source_path WHERE c.text LIKE ? AND ${where.join(' AND ')} LIMIT ?`)
    .all(`%${term}%`, ...params, limit * 4) as Array<Record<string, unknown>>;
   rows.push(...shortRows);
  }
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  const vector = options.embed ? await options.embed.embed(query) : undefined;
  let vectorRanking = new Map<number, number>();
  if (vector) {
   const vectorRows = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at
    FROM memory_chunks c JOIN memory_sources s ON s.path=c.source_path WHERE c.embedding IS NOT NULL AND ${where.join(' AND ')}`).all(...params) as Array<Record<string, unknown>>;
   const ranked = vectorRows.map((row) => ({ row, similarity: cosine(vector, blobVector(row.embedding as Uint8Array)) }))
    .sort((left, right) => right.similarity - left.similarity).slice(0, limit * 4);
   vectorRanking = new Map(ranked.map(({ row }, index) => [Number(row.id), index + 1]));
   for (const { row } of ranked) if (!unique.some((candidate) => candidate.id === row.id)) unique.push(row);
  }
  const keywordRanking = new Map(unique.filter((row) => typeof row.rank === 'number').sort((left, right) => Number(left.rank) - Number(right.rank))
   .map((row, index) => [Number(row.id), index + 1]));
  const hits = unique.map((row) => {
   const id = Number(row.id);
   const lexicalRank = keywordRanking.get(id);
   const semanticRank = vectorRanking.get(id);
   const score = lexicalRank && semanticRank
    ? 1 / (60 + lexicalRank) + 1 / (60 + semanticRank)
    : lexicalRank ? 1 / (60 + lexicalRank) : semanticRank ? 1 / (60 + semanticRank) : 0;
   return {
    path: String(row.source_path), text: String(row.text), startLine: Number(row.start_line), endLine: Number(row.end_line),
    scope: String(row.scope), score, mode: vector ? 'hybrid' as const : 'keyword' as const,
    source: {
     ...(typeof row.session_id === 'string' ? { sessionId: row.session_id } : {}),
     ...(typeof row.origin === 'string' ? { origin: row.origin as MemorySource['origin'] } : {}),
     ...(typeof row.supersedes_key === 'string' ? { supersedesKey: row.supersedes_key } : {}),
     observedAt: String(row.observed_at),
    },
   };
  }).filter((hit) => hit.score > 0).sort((left, right) => right.score - left.score);
  return hits.slice(0, limit);
 }

 await sync();

 return {
  sync,
  search,
  upsert,
  append,
  delete: remove,
  flush() { db.exec('PRAGMA wal_checkpoint(FULL)'); },
  async close() { db.exec('PRAGMA wal_checkpoint(FULL)'); db.close(); },
 };
}

export async function readMemory(workspace: string, path?: string): Promise<string> {
 const files = await memoryFiles(workspace);
 if (path !== undefined) {
  const selected = files.find(file => file.path.split(sep).join('/') === path);
  if (!selected) throw Object.assign(new Error(`Memory resource not found: ${path}`), { statusCode: 404 });
  return selected.content;
 }
 return files.map(({ path, content }) => `## ${path}\n${content}`).join('\n');
}

export async function searchMemory(workspace: string, query: string): Promise<Array<{ path: string; line: string }>> {
 const store = await openMemoryStore(workspace);
 try {
  const hits = await store.search(query);
  const terms = query.match(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu) ?? [];
  const matchingLines = new Map<string, Set<string>>();
  for (const hit of hits) for (const line of hit.text.split(/\r?\n/)) {
   if (!terms.some((term) => line.toLocaleLowerCase().includes(term.toLocaleLowerCase()))) continue;
   const lines = matchingLines.get(hit.path) ?? new Set<string>();
   lines.add(line);
   matchingLines.set(hit.path, lines);
  }
  return [...matchingLines].flatMap(([path, lines]) => [...lines].map((line) => ({ path: path.split('/').join(sep), line })));
 } finally {
  await store.close();
 }
}

export async function saveMemory(workspace: string, content: string): Promise<void> {
 const store = await openMemoryStore(workspace);
 try {
  await store.append(content);
  store.flush();
 } finally {
  await store.close();
 }
}

export async function flushMemory(workspace: string): Promise<void> {
 const store = await openMemoryStore(workspace);
 try {
  await store.sync();
  store.flush();
 } finally {
  await store.close();
 }
}
