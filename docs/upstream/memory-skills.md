# Memory and Skills source migration

Reviewed 2026-12-01. EvoPilot keeps its existing workspace and Pi runtime boundaries; only the narrowly selected algorithms and file conventions below were migrated. No upstream application service, database, model, or dataset is bundled.

## Memory Core

| Upstream | Source evidence | License | Migration |
|---|---|---|---|
| OpenClaw Memory Core, release `v2026.10.8` | [`docs/concepts/memory-builtin.md`](https://github.com/openclaw/openclaw/blob/v2026.10.8/docs/concepts/memory-builtin.md); [`manager-sync-ops.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-sync-ops.ts); [`manager-index-preparation.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-index-preparation.ts); [`manager-db.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/manager-db.ts); [`hybrid.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/extensions/memory-core/src/memory/hybrid.ts); [`markdown-chunks.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/packages/memory-host-sdk/src/host/markdown-chunks.ts) | MIT | Ported the operational model: Markdown is authoritative; chunks carry source line ranges and hashes; sync indexes changed chunks and removes deleted sources; SQLite FTS5/BM25 provides keyword search; optional configured embeddings add vector recall with reciprocal-rank fusion. The release's host/gateway/vector-worker abstractions were not imported. This is an EvoPilot implementation of those mechanisms, not a verbatim code copy. |

Implementation: `agent/memory.ts`. The store uses Node's built-in `node:sqlite`, so it adds no native binding dependency. FTS5 trigram tokenization supports mixed English and Chinese substring recall; short tokens use a parameterized `LIKE` branch. Scope filtering is applied to both lexical and vector candidates. Provider identity is persisted so changing an embedding provider causes chunks to be re-embedded. With no provider configured the store remains keyword-only; it does not invent vectors or semantic results.

The optional OpenAI adapter in `server/memory-configuration.ts` follows the official [Embeddings API](https://developers.openai.com/api/reference/resources/embeddings/methods/create) request and response shape. Enable it with `memory.embeddings.provider: openai` in the server YAML; `text-embedding-3-small` is the default model. Keep `OPENAI_API_KEY` in the server environment. If no embedding provider is configured, retrieval stays keyword-only even if that key is present. Enabling the provider sends chunks and search queries to OpenAI. HTTP or malformed-response errors fail the retrieval request; there is no keyword fallback that hides provider failure.

The SQLite database in `.evopilot/memory.sqlite` is a rebuildable index, not the source of truth. Upserts persist scope and provenance in EvoPilot Markdown frontmatter; sync reads it back. Appended `MEMORY.md` material is marked `untrusted` because it has no more specific source record. FTS chunk text excludes EvoPilot frontmatter, and search results retain path, line range, scope, source, observed time, and rank. Symlink targets are rejected before traversal or writes. `flushMemory(workspace)` is a storage-maintenance helper that syncs and checkpoints SQLite; it is not pre-compaction memory extraction. The core update uses a separate native compaction hook for explicitly requested durable memories, as recorded in `core-memory.md`.

## Skills

| Upstream | Source evidence | License | Migration |
|---|---|---|---|
| Classic Pi coding-agent skills, `v1.7.0` | [`packages/coding-agent/src/core/skills.ts`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/src/core/skills.ts); [`docs/skills.md`](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/skills.md) | MIT | `agent/skills.ts` adapts YAML frontmatter parsing, recursive `SKILL.md` discovery, single-manifest directories, direct Markdown roots, description/name limits, malformed-sibling diagnostics, and progressive reads for skill resources. It does not load Pi ignore-file policy, settings, or model prompt assembly; EvoPilot runtime owns selection and precedence. |

`yaml@2.9.1` (ISC) supplies standards-compliant YAML parsing. Skill descriptions are discoverable without loading bodies; `readSkillResource` loads referenced Markdown or scripts on demand and rejects paths outside the selected skill directory.

## Scientific skill source review

| Source | Pin, license, files reviewed | Decision |
|---|---|---|
| GPTomics/bioSkills | Commit `d91ed3d`; repository MIT; `population-genetics/plink-basics/SKILL.md` | Added `skills/genotype-qc`. It adapts PLINK version-awareness, conversion, allele tracking, QC ordering, and cutoff caveats. No upstream scripts or datasets were copied. |
| ClawBio | `718bcf9b0471c1b255f63974fb62175bd70c88cb`; root and selected PCA skill MIT; `skills/claw-ancestry-pca/SKILL.md` | Existing `skills/population-structure` adaptation retains its attribution and local license; no reference data or upstream script is bundled. |
| BioMate-KB | `c9bd4d8eb6edc5308a8f55e6184dce9e8afadf12`; `skills/general/pcamethods/SKILL.md`; CC-BY-4.0 content | Reviewed and not migrated: its microarray/imputation and R/Bioconductor workflow is outside the initial VCF/PGEN analysis chain. |
| Golden2002/population-genetics-skill | No source revision, file, or license was verified in this session | Not imported or attributed. A precise source/license review is required before migration. |
| User-local Sprime workflow | `C:/Users/xiao/Desktop/Sprime-workflow/Sprime-workflow-main/README.md` and `Pipeline/2_Sprime_Calculate.sh`; no Git revision or license file was present | README workflow order was inspected as a reference only. No code was copied or redistributed; a pinned, licensed source is still required before adding scripts. |

These choices intentionally avoid presenting unverified code or source terms as verified. The current domain material describes genotype QC and population structure; it does not claim a validated ancient-introgression pipeline.

## Focused verification

The focused checks are `tests/deep-memory.test.ts`, `tests/deep-skills.test.ts`, and existing `tests/agent-resources.test.ts`. They cover incremental update/delete and Chinese/English recall, provenance persistence across index rebuild, configured vector-provider mode, scope isolation, workspace boundary checks, YAML discovery, progressive resources, diagnostics, and skill-path boundaries. No benchmark or full scientific evaluation is represented by these tests.
