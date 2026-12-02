# Context, resource reading, and pruning evidence

Reviewed for this implementation against the installed `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, and `@earendil-works/pi-schema` packages at `1.7.0` (MIT). The implementation stays inside the native harness hooks and conversation documents; it does not add another runtime, transcript, compaction engine, or summarizer.

## Native Pi Durable boundary

The installed `dist/harness/types.d.ts` and `dist/harness/compaction.d.ts` define the extension ABI used here:

- `GenerationTask.beforeRequest({ messages }, api, context)` can return `{ messages }`. Pi uses that projection for the provider request only; the persisted transcript stays unchanged.
- `PromptSection` renders against `PromptInput`, including the request's conversation ID and resolved agent tools. Extension sections support `{ tag: false }`.
- `CompactionTask.beforeCompact` runs after native range selection and receives `reason`, `entries`, `messages`, and `firstKept`. Its decision can only be `undefined`, `{ kind: 'decline' }`, or `{ kind: 'summary', summary }`. Returning `undefined` keeps the built-in native summary flow. There is no `afterCompact` callback and no way to append extra summarizer instructions from this hook.
- The same `CompactionTask` path handles manual and automatic/overflow compaction. The fixture tests exercise the installed scheduler and provider through both paths.

The hook therefore records only already-known continuity in the existing `ResearchStateDoc`: task pointer, HOT state keys, verified resource URIs, source entry IDs, and a timestamp. It does not copy conversation text or invent a replacement summary. The next context builder can expose retained resource URIs for on-demand `read_resource`; current user input takes precedence over an older continuity task. A new query changes task focus while references remain available as low-priority cold pointers, subject to the persisted policy.

## Upstream mechanisms adapted

- [Oh My Pi compaction design](https://github.com/can1357/oh-my-pi/blob/e0bb6062bd9613eb1fec69d4382378bcfaa02370/docs/compaction.md) (reviewed at commit `e0bb6062bd9613eb1fec69d4382378bcfaa02370`, MIT) describes superseded tool-result pruning, protected project instructions/skills, and recoverability. This implementation uses only the narrow same-path, same-read-window case: a successful old `read`, a successful later `write`/`edit`, and a successful matching reread. It edits the upcoming request projection, keeps every assistant tool call/result pair and durable transcript entry, skips errors and protected project/skill paths, and archives the full old text before replacing it with a URI notice. No OMP source code was copied.
- [pi-condense pruning notes](https://github.com/jjuraszek/pi-condense/blob/bc62297e9c9c91f58ffba69f2659afe868c4095b/PRUNING.md) and [repository license](https://github.com/jjuraszek/pi-condense/blob/bc62297e9c9c91f58ffba69f2659afe868c4095b/LICENSE) (reviewed at commit `bc62297e9c9c91f58ffba69f2659afe868c4095b`, MIT) informed the recoverable-reference model. Here the stable `tool-result://<conversation>/<sha256>` URI is served by the same paged resource reader used by the explicit `read_resource` tool. No pi-condense code was copied.
- [Pi Durable 1.7.0 source](https://github.com/earendil-works/pi/tree/main/packages/durable) remains authoritative for the lifecycle and durable conversation entries. The exact installed declarations were checked locally so later upstream changes cannot silently redefine the integration ABI.

These are mechanism-level adaptations, not ports of source files. No third-party source code was copied or modified, so there are no added source-file license headers.

The main-thread final review also fetched the actual implementation at those same immutable revisions: OMP [`packages/agent/src/compaction/pruning.ts`](https://github.com/can1357/oh-my-pi/blob/e0bb6062bd9613eb1fec69d4382378bcfaa02370/packages/agent/src/compaction/pruning.ts) and pi-condense [`src/pruner.ts`](https://github.com/jjuraszek/pi-condense/blob/bc62297e9c9c91f58ffba69f2659afe868c4095b/src/pruner.ts). OMP groups paired tool results by supersede keys and protects tools; its implementation also mutates Classic session entries and depends on its tokenizer, cache accounting and compaction-boundary types. pi-condense uses indexed occurrence records, recovery stubs, chain summaries and orphan sweeping. Those storage/indexer and summarizer mechanisms are deliberately excluded: Pi Durable already owns EvoPilot's transcript/replay, and this pass only replaces a proven stale read body in the provider projection. The current implementation retains the latest successful read and every call/result pair, checks positive estimated savings, and serves the full archived result through the existing reader. OMP's full age-based pruning and provider cache-TTL heuristics are not claimed as implemented or benchmarked.

## Context projection and resources

The builder budgets estimated tokens for native messages, active tool schemas, rendered stable EvoPilot sections (including the project section tags and `AGENTS.md`), selected research context, and an output reserve. Its estimator is deliberately conservative for non-ASCII text; it is an estimate rather than provider usage. HOT facts are never silently removed: if they exceed the available research budget, the projection includes them and reports a capacity shortfall. Optional sources are omitted by priority and can be retrieved by URI.

The native `GenerationTask` hook runs pruning first and then renders the selected projection into the actual provider request. `getContext()` reports a projection over Pi's current native view without writing archives on polling calls, while the request hook sees the post-pruning projection. Their estimates can differ when a superseded read was pruned; the provider-request projection event is the request-time measurement.

`read_resource` and the service/API reader share the same resolver. It checks the project and persisted conversation binding, profile capabilities, explicit scientific references, job grants, related-job artifact grants, and actual memory record scope. A model request must supply its real conversation binding; an owner API call can use the project owner boundary. Dataset/evidence reads are unsupported when a runtime has no resource catalog rather than fabricating metadata.

For ordinary resource pages, `offset` and `nextOffset` are Unicode code-point positions. For `tool-result://` pages, they are UTF-8 byte positions. Callers must continue with the returned `nextOffset`; tool-result pages extend their end to a UTF-8 boundary and reject offsets inside a multibyte character.

## Focused verification

`tests/core-context.test.ts` exercises:

- HOT preservation and optional-source omission under an overfull budget.
- Multibyte tool-result page concatenation and invalid continuation-byte offsets.
- Cross-project and fresh-child resource denials, explicit skill/memory access, memory scope metadata, missing tool-output references, URI decode errors, and job/artifact authorization.
- Real native provider requests selecting relevant dataset/evidence and excluding unrelated sources/common-word skill matches.
- Real `GenerationTask.beforeRequest` pruning after read/write/reread, full archive recovery through `read_resource`, and unchanged durable pairing/history.
- Real manual and automatic native compaction, persisted continuity, next-request resource recovery, and current-task precedence.
- Real Memory extension registration on the native manual-compaction fixture: only an explicit “Please remember …” request is flushed, then found through the project memory store search.

The nine checks use a deterministic Pi `fauxProvider` fixture; no live model call is represented by these checks.
