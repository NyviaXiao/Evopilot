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
 conversationId?: string;
 task?: string;
 origin?: 'owner' | 'agent' | 'untrusted' | 'system';
 supersedesKey?: string;
}

export interface MemoryHit {
 id: string;
 path: string;
 text: string;
 startLine: number;
 endLine: number;
 scope: string;
 score: number;
 mode: 'keyword' | 'hybrid';
 source: MemorySource & { observedAt: string };
}

export interface MemoryRecord {
 id: string;
 content: string;
 scope: string;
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
 get(id: string, scope?: string): Promise<MemoryRecord | null>;
 upsert(input: { id: string; content: string; scope?: string; source?: MemorySource }): Promise<void>;
 update(input: { id: string; content: string; scope?: string; source?: MemorySource }): Promise<void>;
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

function queryTerms(query: string): { strictFts: string | null; relaxedFts: string | null; ftsTerms: string[]; shortTerms: string[] } {
 const terms = query.normalize('NFKC').toLocaleLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu) ?? [];
 const ftsTerms: string[] = [];
 const shortTerms: string[] = [];
 const stopWords = new Set(['a', 'an', 'and', 'are', 'at', 'before', 'by', 'did', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'was', 'we', 'what', 'with', '我们', '之前', '进行', '使用', '了', '什么', '在', '中']);
 for (const rawTerm of terms) {
  const term = rawTerm.replace(/我们|之前|进行|使用了?|什么|在/gu, '');
  if (!term || stopWords.has(term)) continue;
  if (/\p{Script=Han}/u.test(term)) {
   const chars = Array.from(term);
   if (chars.length < 3) shortTerms.push(term);
   else for (let i = 0; i <= chars.length - 3; i++) ftsTerms.push(chars.slice(i, i + 3).join(''));
  } else if (Array.from(term).length < 3) shortTerms.push(term);
  else ftsTerms.push(term);
 }
 const uniqueFts = [...new Set(ftsTerms)];
 const strictFts = uniqueFts.length ? uniqueFts.map((term) => `"${term.replaceAll('"', '""')}"`).join(' AND ') : null;
 const relaxedFts = uniqueFts.length ? uniqueFts.map((term) => `"${term.replaceAll('"', '""')}"`).join(' OR ') : null;
 return { strictFts, relaxedFts, ftsTerms: uniqueFts, shortTerms: [...new Set(shortTerms)], };
}

function escapeLike(value: string): string {
 return value.replace(/[\\%_]/g, '\\$&');
}

function memoryIdFromPath(path: string, scope: string): string {
 const prefix = `memory/${scope}/`;
 return path.startsWith(prefix) ? path.slice(prefix.length).replace(/\.md$/u, '') : path;
}

function memoryPathForId(id: string, scope: string): string {
 return id === 'MEMORY.md' || id === 'USER.md' || id.startsWith('memory/') && id.endsWith('.md')
  ? id : `memory/${scope}/${id}.md`;
}

function memoryScopeForFile(path: string, declaredScope?: string): string {
 const pathScope = /^memory\/(project|user|session)\//iu.exec(path)?.[1] ?? (path === 'USER.md' ? 'user' : undefined);
 return pathScope ?? declaredScope ?? 'project';
}

function validateMemoryId(id: string): void {
 const directPath = id === 'MEMORY.md' || id === 'USER.md' || id.startsWith('memory/') && id.endsWith('.md');
 const valid = directPath
  ? /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\.md$/u.test(id) && id.split('/').every((part) => part !== '.' && part !== '..')
  : /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9._-]+)*$/u.test(id) && id.split('/').every((part) => part !== '.' && part !== '..');
 if (!valid) throw new Error(`Invalid memory id: ${id}`);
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
 const body = content.slice(match[0].length);
 const separator = body.match(/^\r?\n/u)?.[0];
 return {
  body: separator ? body.slice(separator.length) : body,
  lineOffset: (match[0].match(/\n/g) ?? []).length + (separator ? 1 : 0),
  ...(typeof root.scope === 'string' ? { scope: root.scope } : {}),
  source: {
   ...(typeof source.origin === 'string' ? { origin: source.origin as MemorySource['origin'] } : {}),
   ...(typeof source.sessionId === 'string' ? { sessionId: source.sessionId } : {}),
   ...(typeof source.conversationId === 'string' ? { conversationId: source.conversationId } : {}),
   ...(typeof source.task === 'string' ? { task: source.task } : {}),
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
   observed_at TEXT NOT NULL,
   conversation_id TEXT,
   task TEXT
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
 const sourceColumns = new Set((db.prepare('PRAGMA table_info(memory_sources)').all() as Array<{ name: string }>).map(({ name }) => name));
 if (!sourceColumns.has('conversation_id')) db.exec('ALTER TABLE memory_sources ADD COLUMN conversation_id TEXT');
 if (!sourceColumns.has('task')) db.exec('ALTER TABLE memory_sources ADD COLUMN task TEXT');

 let embeddingProviderMatches = !options.embed;
 if (options.embed) {
  if (!options.embed.id.trim()) throw new Error('Embedding provider requires a stable id.');
  const provider = db.prepare('SELECT value FROM memory_meta WHERE key=?').get('embedding_provider') as { value: string } | undefined;
  embeddingProviderMatches = provider?.value === options.embed.id;
  if (provider && !embeddingProviderMatches) {
   db.prepare('UPDATE memory_sources SET content_hash=?').run('');
   db.prepare('UPDATE memory_chunks SET embedding=NULL').run();
  }
  db.prepare('INSERT INTO memory_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
   .run('embedding_provider', options.embed.id);
 }

 const findSource = db.prepare('SELECT content_hash, scope, origin, session_id, supersedes_key, observed_at, conversation_id, task FROM memory_sources WHERE path = ?');
 const deleteChunks = db.prepare('DELETE FROM memory_chunks WHERE source_path = ?');
 const findReusableEmbedding = db.prepare('SELECT embedding FROM memory_chunks WHERE chunk_hash = ? AND embedding IS NOT NULL LIMIT 1');
 const insertSource = db.prepare(`INSERT INTO memory_sources(path, content_hash, scope, origin, session_id, supersedes_key, observed_at, conversation_id, task)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET content_hash=excluded.content_hash, scope=excluded.scope,
  origin=excluded.origin, session_id=excluded.session_id, supersedes_key=excluded.supersedes_key, observed_at=excluded.observed_at,
  conversation_id=excluded.conversation_id, task=excluded.task`);
 const insertChunk = db.prepare('INSERT INTO memory_chunks(source_path, scope, text, start_line, end_line, chunk_hash, embedding) VALUES(?, ?, ?, ?, ?, ?, ?)');
 const updateChunk = db.prepare('UPDATE memory_chunks SET scope=?, start_line=?, end_line=?, embedding=? WHERE id=?');
 const queryEmbeddingCache = new Map<string, Promise<number[]>>();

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
   ...(metadata.source?.conversationId ?? (typeof previous?.conversation_id === 'string' ? previous.conversation_id : undefined)
    ? { conversationId: metadata.source?.conversationId ?? String(previous?.conversation_id) } : {}),
   ...(metadata.source?.task ?? (typeof previous?.task === 'string' ? previous.task : undefined)
    ? { task: metadata.source?.task ?? String(previous?.task) } : {}),
   ...(metadata.source?.supersedesKey ?? (typeof previous?.supersedes_key === 'string' ? previous.supersedes_key : undefined)
    ? { supersedesKey: metadata.source?.supersedesKey ?? String(previous?.supersedes_key) } : {}),
  };
  const scope = memoryScopeForFile(path, metadata.scope ?? (typeof previous?.scope === 'string' ? previous.scope : undefined));
  const chunks = chunkMarkdown(metadata.body, { maxChars: options.chunkChars, overlapChars: options.overlapChars }).map((chunk) => ({
   ...chunk,
   startLine: chunk.startLine + metadata.lineOffset,
   endLine: chunk.endLine + metadata.lineOffset,
  }));
  const oldRows = db.prepare('SELECT id, chunk_hash, embedding FROM memory_chunks WHERE source_path = ?').all(path) as Array<{ id: number; chunk_hash: string; embedding: Uint8Array | null }>;
  const oldByHash = new Map<string, Array<{ id: number; embedding: Uint8Array | null }>>();
  for (const row of oldRows) {
   const matches = oldByHash.get(row.chunk_hash) ?? [];
   matches.push({ id: row.id, embedding: row.embedding });
   oldByHash.set(row.chunk_hash, matches);
  }
  const planned = chunks.map((chunk) => {
   const matches = oldByHash.get(chunk.hash);
   const old = matches?.shift();
   const shared = !old?.embedding && embeddingProviderMatches
    ? findReusableEmbedding.get(chunk.hash) as { embedding: Uint8Array } | undefined
    : undefined;
   return { ...chunk, id: old?.id, embedding: embeddingProviderMatches ? old?.embedding ?? shared?.embedding ?? null : null };
  });
  const embeddingIndices = planned.flatMap((chunk, index) => options.embed && !chunk.embedding ? [index] : []);
  const vectors = new Map<number, number[]>();
  if (options.embed) {
   for (let start = 0; start < embeddingIndices.length; start += 4) {
    const batch = embeddingIndices.slice(start, start + 4);
    const embedded = await Promise.all(batch.map((index) => options.embed!.embed(planned[index]!.text)));
    for (const [batchIndex, vector] of embedded.entries()) vectors.set(batch[batchIndex]!, vector);
   }
  }
  const observedAt = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
   const retainedIds = new Set(planned.flatMap((chunk) => chunk.id === undefined ? [] : [chunk.id]));
   for (const row of oldRows) if (!retainedIds.has(row.id)) {
    db.prepare('DELETE FROM memory_fts WHERE rowid = ?').run(row.id);
    db.prepare('DELETE FROM memory_chunks WHERE id = ?').run(row.id);
   }
   insertSource.run(path, contentHash, scope, source.origin ?? 'owner', source.sessionId ?? null, source.supersedesKey ?? null,
    metadata.observedAt ?? observedAt, source.conversationId ?? null, source.task ?? null);
   for (const [index, chunk] of planned.entries()) {
    const vector = vectors.get(index);
    const embedding = vector ? vectorBlob(vector) : chunk.embedding;
    if (chunk.id !== undefined) updateChunk.run(scope, chunk.startLine, chunk.endLine, embedding, chunk.id);
    else {
     const result = insertChunk.run(path, scope, chunk.text, chunk.startLine, chunk.endLine, chunk.hash, embedding);
     db.prepare('INSERT INTO memory_fts(rowid, text) VALUES(?, ?)').run(Number(result.lastInsertRowid), chunk.text);
    }
   }
   db.exec('COMMIT');
   if (options.embed) embeddingProviderMatches = true;
  } catch (error) {
   db.exec('ROLLBACK');
   throw error;
  }
 }

 async function get(id: string, scope = 'project'): Promise<MemoryRecord | null> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(scope)) throw new Error(`Invalid memory scope: ${scope}`);
  validateMemoryId(id);
  await sync();
  const sourcePath = memoryPathForId(id, scope);
  const file = (await memoryFiles(root)).find((entry) => entry.path.split(sep).join('/') === sourcePath);
  if (!file) return null;
  const metadata = readMemoryMetadata(file.content);
  if (memoryScopeForFile(sourcePath, metadata.scope) !== scope) return null;
  return {
   id,
   content: metadata.body.trim(),
   scope: metadata.scope ?? scope,
   source: {
    origin: metadata.source?.origin ?? 'owner',
    ...(metadata.source?.sessionId ? { sessionId: metadata.source.sessionId } : {}),
    ...(metadata.source?.conversationId ? { conversationId: metadata.source.conversationId } : {}),
    ...(metadata.source?.task ? { task: metadata.source.task } : {}),
    ...(metadata.source?.supersedesKey ? { supersedesKey: metadata.source.supersedesKey } : {}),
    observedAt: metadata.observedAt ?? '',
   },
  };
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
  validateMemoryId(input.id);
  const relativePath = memoryPathForId(input.id, scope);
  const path = join(root, ...relativePath.split('/'));
  await assertWorkspacePathSafe(root, path);
  const directPath = relativePath === input.id;
  if (directPath) {
   const existingFile = (await memoryFiles(root)).find((entry) => entry.path.split(sep).join('/') === relativePath);
   const declaredScope = existingFile ? readMemoryMetadata(existingFile.content).scope : undefined;
   if (memoryScopeForFile(relativePath, declaredScope) !== scope) throw new Error('Memory item is outside the authorized scope.');
  }
  await mkdir(dirname(path), { recursive: true });
  await assertWorkspacePathSafe(root, path);
  const previous = findSource.get(relativePath) as Record<string, unknown> | undefined;
  const provenance = input.source ?? {
   ...(typeof previous?.origin === 'string' ? { origin: previous.origin as MemorySource['origin'] } : { origin: 'agent' as const }),
   ...(typeof previous?.session_id === 'string' ? { sessionId: previous.session_id } : {}),
   ...(typeof previous?.conversation_id === 'string' ? { conversationId: previous.conversation_id } : {}),
   ...(typeof previous?.task === 'string' ? { task: previous.task } : {}),
   ...(typeof previous?.supersedes_key === 'string' ? { supersedesKey: previous.supersedes_key } : {}),
  };
  const current = previous ? await get(input.id, scope) : null;
  if (current && current.content === input.content.trim() && current.scope === scope &&
   current.source.origin === (provenance.origin ?? 'owner') && current.source.sessionId === provenance.sessionId &&
   current.source.conversationId === provenance.conversationId && current.source.task === provenance.task &&
   current.source.supersedesKey === provenance.supersedesKey) return;
  const observedAt = new Date().toISOString();
  const content = memoryFileWithMetadata(input.content, scope, provenance, observedAt);
  await writeFile(path, content, 'utf8');
  await indexFile(relativePath, content, previous);
 }

 async function update(input: { id: string; content: string; scope?: string; source?: MemorySource }): Promise<void> {
  const scope = input.scope ?? 'project';
  const current = await get(input.id, scope);
  if (!current) throw new Error(`Memory item not found: ${scope}/${input.id}`);
  if (current.content === input.content.trim()) return;
  const revision = createHash('sha256').update(current.content).digest('hex').slice(0, 16);
  const historyId = `history/${input.id}/${revision}`;
  await upsert({
   id: historyId,
   scope,
   content: current.content,
   source: { ...current.source, supersedesKey: input.id },
  });
  await upsert({
   ...input,
   scope,
   source: { ...current.source, ...input.source, supersedesKey: historyId },
  });
 }

 async function remove(id: string, scope = 'project'): Promise<void> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(scope)) throw new Error(`Invalid memory scope: ${scope}`);
  validateMemoryId(id);
  const current = await get(id, scope);
  if (!current) return;
  const relativePath = memoryPathForId(id, scope);
  const path = join(root, ...relativePath.split('/'));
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
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Memory search limit must be a positive integer.');
  const terms = queryTerms(query);
  if (!terms.strictFts && !terms.shortTerms.length) return [];
  const where: string[] = ["c.source_path NOT LIKE 'memory/' || c.scope || '/history/%'"];
  const params: SQLInputValue[] = [];
  if (scopes.length) {
   where.push(`c.scope IN (${scopes.map(() => '?').join(',')})`);
   params.push(...scopes);
  } else return [];
  const selectRows = `SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at, s.conversation_id, s.task, bm25(memory_fts) AS rank
   FROM memory_fts JOIN memory_chunks c ON c.id=memory_fts.rowid JOIN memory_sources s ON s.path=c.source_path
   WHERE memory_fts MATCH ? AND ${where.join(' AND ')} ORDER BY rank LIMIT ?`;
  type LexicalCandidate = { row: Record<string, unknown>; strict: boolean; coverage: number };
  const lexical = new Map<number, LexicalCandidate>();
  const queryTermsForMatch = [...terms.ftsTerms, ...terms.shortTerms];
  const normalizedText = (row: Record<string, unknown>) => String(row.text).normalize('NFKC').toLocaleLowerCase();
  const coverage = (row: Record<string, unknown>) => queryTermsForMatch.filter((term) => normalizedText(row).includes(term)).length;
  const mergeLexical = (row: Record<string, unknown>, strict: boolean) => {
   const id = Number(row.id);
   const existing = lexical.get(id);
   if (!existing) lexical.set(id, { row, strict, coverage: coverage(row) });
   else {
    const previousRank = typeof existing.row.rank === 'number' ? Number(existing.row.rank) : undefined;
    const nextRank = typeof row.rank === 'number' ? Number(row.rank) : undefined;
    if (previousRank === undefined && nextRank !== undefined || previousRank !== undefined && nextRank !== undefined && nextRank < previousRank) existing.row = row;
    existing.strict ||= strict;
    existing.coverage = Math.max(existing.coverage, coverage(row));
   }
  };
  const shortMatches = (row: Record<string, unknown>) => terms.shortTerms.every((term) => normalizedText(row).includes(term));
  let strictRows: Array<Record<string, unknown>> = [];
  if (terms.strictFts) strictRows = db.prepare(selectRows).all(terms.strictFts, ...params, limit * 4) as Array<Record<string, unknown>>;
  for (const row of strictRows) if (shortMatches(row)) mergeLexical(row, true);
  if (!terms.strictFts && terms.shortTerms.length) {
   const strictShortRows: Array<Record<string, unknown>> = [];
   for (const term of terms.shortTerms) {
    const matches = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at, s.conversation_id, s.task
     FROM memory_chunks c JOIN memory_sources s ON s.path=c.source_path
     WHERE c.text LIKE ? ESCAPE char(92) AND ${where.join(' AND ')} LIMIT ?`)
     .all(`%${escapeLike(term)}%`, ...params, limit * 4) as Array<Record<string, unknown>>;
    strictShortRows.push(...matches);
   }
   const shortIds = new Map<number, { row: Record<string, unknown>; matched: Set<string> }>();
   for (const row of strictShortRows) {
    const id = Number(row.id);
    const found = shortIds.get(id) ?? { row, matched: new Set<string>() };
    for (const term of terms.shortTerms) if (normalizedText(row).includes(term)) found.matched.add(term);
    shortIds.set(id, found);
   }
   for (const [id, candidate] of shortIds) if (candidate.matched.size === terms.shortTerms.length) mergeLexical({ ...candidate.row, id }, true);
  }

  const strictCount = [...lexical.values()].filter((candidate) => candidate.strict).length;
  if (strictCount < Math.min(3, limit)) {
   if (terms.relaxedFts) {
    const relaxedRows = db.prepare(selectRows).all(terms.relaxedFts, ...params, limit * 8) as Array<Record<string, unknown>>;
    for (const row of relaxedRows) mergeLexical(row, false);
   }
   for (const term of terms.shortTerms) {
    const shortRows = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at, s.conversation_id, s.task
     FROM memory_chunks c JOIN memory_sources s ON s.path=c.source_path
     WHERE c.text LIKE ? ESCAPE char(92) AND ${where.join(' AND ')} LIMIT ?`)
     .all(`%${escapeLike(term)}%`, ...params, limit * 8) as Array<Record<string, unknown>>;
    for (const row of shortRows) mergeLexical(row, false);
   }
  }

  const rankedLexical = [...lexical.values()].sort((left, right) =>
   Number(right.strict) - Number(left.strict) || right.coverage - left.coverage ||
   (typeof left.row.rank === 'number' ? Number(left.row.rank) : Number.POSITIVE_INFINITY) -
   (typeof right.row.rank === 'number' ? Number(right.row.rank) : Number.POSITIVE_INFINITY) ||
   Number(left.row.id) - Number(right.row.id));
  const rows = rankedLexical.map(({ row }) => row);
  const normalizedQuery = query.normalize('NFKC').trim().toLocaleLowerCase();
  let vectorPromise = queryEmbeddingCache.get(normalizedQuery);
  if (options.embed && !vectorPromise) {
   vectorPromise = options.embed.embed(query);
   if (queryEmbeddingCache.size >= 64) queryEmbeddingCache.delete(queryEmbeddingCache.keys().next().value!);
   queryEmbeddingCache.set(normalizedQuery, vectorPromise);
  }
  let vector: number[] | undefined;
  if (vectorPromise) {
   try {
    vector = await vectorPromise;
   } catch (error) {
    queryEmbeddingCache.delete(normalizedQuery);
    throw error;
   }
  }
  const unique = [...rows];
  let vectorRanking = new Map<number, number>();
  if (vector) {
   const vectorRows = db.prepare(`SELECT c.*, s.origin, s.session_id, s.supersedes_key, s.observed_at, s.conversation_id, s.task
    FROM memory_chunks c JOIN memory_sources s ON s.path=c.source_path WHERE c.embedding IS NOT NULL AND ${where.join(' AND ')}`).all(...params) as Array<Record<string, unknown>>;
   const ranked = vectorRows.map((row) => ({ row, similarity: cosine(vector, blobVector(row.embedding as Uint8Array)) }))
    .sort((left, right) => right.similarity - left.similarity).slice(0, limit * 4);
   vectorRanking = new Map(ranked.map(({ row }, index) => [Number(row.id), index + 1]));
   for (const { row } of ranked) if (!unique.some((candidate) => candidate.id === row.id)) unique.push(row);
  }
  const keywordRanking = new Map(rankedLexical.map(({ row }, index) => [Number(row.id), index + 1]));
  const hits = unique.map((row) => {
   const id = Number(row.id);
   const lexicalRank = keywordRanking.get(id);
   const semanticRank = vectorRanking.get(id);
   const score = lexicalRank && semanticRank
    ? 1 / (60 + lexicalRank) + 1 / (60 + semanticRank)
    : lexicalRank ? 1 / (60 + lexicalRank) : semanticRank ? 1 / (60 + semanticRank) : 0;
   return {
    id: memoryIdFromPath(String(row.source_path), String(row.scope)),
    path: String(row.source_path), text: String(row.text), startLine: Number(row.start_line), endLine: Number(row.end_line),
    scope: String(row.scope), score, mode: vector ? 'hybrid' as const : 'keyword' as const,
    source: {
     ...(typeof row.session_id === 'string' ? { sessionId: row.session_id } : {}),
     ...(typeof row.conversation_id === 'string' ? { conversationId: row.conversation_id } : {}),
     ...(typeof row.task === 'string' ? { task: row.task } : {}),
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
  get,
  upsert,
  update,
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
