# Core Memory Retrieval and Curation

Reviewed for the EvoPilot 3.0 core harness update on 2026-12-02. This record supplements `memory-skills.md`; it does not replace its existing source notes.

## Upstream evidence and license

OpenClaw Memory Core is pinned to release tag [`v2026.10.8`](https://github.com/openclaw/openclaw/tree/v2026.10.8). The repository license at that tag is MIT ([`LICENSE`](https://github.com/openclaw/openclaw/blob/v2026.10.8/LICENSE)). The inspected source includes:

- [`manager-source-sync-ops.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-source-sync-ops.ts): unchanged source hashes skip indexing, deleted files remove their index rows, and work is bounded by the configured concurrency.
- [`manager-sync-ops.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-sync-ops.ts): embedding provider identity controls index generation; provider changes require a compatible rebuild rather than mixing vector models.
- The existing migration record also identifies [`manager-index-preparation.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-index-preparation.ts), [`manager-db.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-db.ts), [`hybrid.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/hybrid.ts), and [`markdown-chunks.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/packages/memory-host-sdk/src/host/markdown-chunks.ts) as the chunk preparation, storage, fusion, and Markdown chunking references.

No OpenClaw source code is copied into EvoPilot. The implementation adapts these operational ideas to the existing SQLite FTS5/trigram store, local Markdown files, and Pi Durable extensions. OpenClaw's workspace locks, vector extension, provider runtime, worker pipeline, session corpus, fallback provider lifecycle, and Gateway are excluded.

## EvoPilot behavior and call path

`agent/extensions/memory.ts` registers `search_memory`, `get_memory`, `save_memory`, `update_memory`, and `delete_memory` against the runtime's existing per-project `MemoryStore` singleton. Every call reads its persisted conversation binding, requires the `memory` capability, limits reads and writes to `memoryScopes`, and rejects writes for read-only conversations. The read-only extension publishes only search/get tools. Events contain IDs, scopes, result counts, and status; they do not include queries or memory text.

`agent/memory.ts` keeps Markdown as the authoritative store and SQLite as a rebuildable index:

1. Query text is Unicode-normalized and deduplicated. Common query filler is removed while scientific terms such as LD, QC, K8, population terms, BMM, and introgression remain searchable.
2. Exact FTS5/BM25 and short-term escaped-LIKE candidates are collected first. If that set is too small, an OR query gathers partial matches. Stable chunk IDs merge both branches without losing BM25 rank; strict candidates remain ahead of relaxed candidates. RRF combines lexical and optional vector ranks.
3. Search returns stable item IDs, scope, source provenance, and line ranges. Historical correction files remain addressable through `get_memory`, but ordinary search excludes the `history/` paths so superseded values do not compete with the current item.
4. `update_memory` retains the prior text at a deterministic history ID and links the current item to it. Repeated saves with identical content do not rewrite timestamps or append duplicates. The legacy `memory/MEMORY.md` and manually authored Markdown IDs resolve back to their original file paths for read/update/delete.
5. Incremental indexing preserves chunk row IDs and vectors for unchanged chunks, reuses equal chunk vectors across files when the configured model identity matches, removes deleted rows, embeds changed chunks in batches of four, and caches repeated query embeddings per store. A provider/model change invalidates stored vectors before reindexing. Keyword-only mode remains independent of embeddings.
6. The native `CompactionTask.beforeCompact` hook saves only root-conversation user-authored lines explicitly marked `remember ...` or `请记住...`, under project scope and with owner/session/conversation/task provenance. Automatic and manual compaction use the same hook. It does not copy the native summary, ResearchState, job state, or ordinary conversation text into long-term memory and does not start another model call.

## Evidence and limits

Focused deterministic checks live in `tests/core-memory.test.ts` and `tests/core-memory-extension.test.ts`. They cover short/long mixed-language retrieval, strict and relaxed ordering, scope filtering, literal LIKE handling, FTS/LIKE deduplication, keyword and hybrid search, stable-ID CRUD, correction history, legacy Markdown paths, embedding reuse/model invalidation/concurrency, read-only policy, and the registered compaction hook's explicit-memory flush. The flush test invokes the actual Pi Durable `beforeCompact` handler directly; a full automatic and manual compaction run remains part of the shared runtime integration check.

The server configuration still offers the existing OpenAI embeddings adapter only. The `MemoryStoreOptions.embed` interface accepts other compatible providers, but no additional endpoint/auth configuration was added because no second provider was required for this pass. The vector tests use deterministic fixtures; they do not establish real-provider retrieval quality. User-scoped records are scoped within each project workspace today and are not a cross-project shared profile. Automatic flush is intentionally limited to an explicit root-conversation user memory request. Child submissions may be authored by the parent model, so their user-role task text is not relabeled as owner-authored memory; children use the normal agent-provenance curation tools instead. Important reusable method experience still relies on the model's normal curation tools.
