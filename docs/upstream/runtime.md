# Pi Durable runtime migration evidence

## Pinned upstream artifact

EvoPilot pins `@earendil-works/pi-durable`, `@earendil-works/pi-ai`, `@earendil-works/pi-schema`, `@earendil-works/chord`, and the Pi Code Mode dependency at `1.7.0`. The root manifest and lockfile fix those versions; the lockfile records the npm tarball URLs and integrity hashes. The installed Durable package manifest identifies `https://github.com/earendil-works/pi` (`packages/durable`) and the MIT license.

The installed `pi-durable` package includes JavaScript source maps with embedded `sourcesContent`. The `codemode/codemode.js.map`, `tool-search/tool-search.js.map`, `harness/tool.js.map`, and `harness/harness.js.map` maps identify their upstream TypeScript sources and contain source text. The installed declarations and README were checked against those artifacts; implementation uses the installed 1.7.0 API, not current-branch documentation or guessed interfaces.

## Native capabilities used

- **Tool Search and Deferred Tools:** `createToolSearchExtension()` is imported from `@earendil-works/pi-durable/tool-search`. Scientific, job, literature, skill, and memory tools are registered as deferred where appropriate. Pi Durable searches their actual names, descriptions, and schemas and adds selected tools to the conversation's model tool set.
- **Code Mode:** `createCodemodeExtension()` is imported from `@earendil-works/pi-durable/codemode` and runs with `CodemodeSandbox` from `@earendil-works/pi-codemode`. The installed README/source describes QuickJS isolation, nested `executeTool()` calls, journaled results, and deterministic replay. No host `eval` or second tool scheduler was added.
- **Tool policy and approvals:** `ToolTask.beforeTool` is a native hook. The installed hook contract allows durable signal parking and rechecks on wake. Approval requests are persisted by the application Registry; runtime waits with a Pi signal and re-runs the approval check before inserting the approved request ID into the original tool arguments.
- **Conversation history:** `Conversation.entries(query, limit, cursor, context)` provides fork-aware raw entries and a native continuation cursor. `AgentRuntime.history()` exposes descending pages directly; the app does not make its event projection the message authority.
- **Research state:** `ResearchStateDoc` is a latest-only conversation document created with `defineDoc`. Reads and writes use the Durable `Harness.snapshot()` and `Harness.commit()` APIs. Forks inherit the actual document according to its configured semantics.
- **Subagents:** children are real Pi conversations with native submissions and notification signals. Foreground calls park using `SubmissionSettled`; parallel and background submissions remain independently queryable after the caller returns. Parent-child metadata is a small conversation document, not a second task queue.
- **Execution environment:** `HarnessOptions.env` accepts the app's injected `ExecutionEnv` factory. When configured, a factory result of `undefined` stays disabled; the runtime does not fall back to host execution. Native coding tools use Pi Durable's `createCodingTools()` and the selected environment.

## EvoPilot additions

EvoPilot-specific context selection lives in `agent/context.ts`: it estimates tokens from serialized structured values, budgets against the configured model's actual context window, transcript messages, tool schemas, stable prompt, and a reserve, then selects complete resources by layer and priority. The estimate is explicitly approximate; no tokenizer accuracy is claimed and no selected JSON or research fact is cut by character count.

Large tool outputs are written in full to the runtime's persistent `tool-results/<conversation>/<sha256>.txt` store. The model receives a bounded preview and a `tool-result://` reference; `read_tool_result` and the API `readResource()` resolve bounded pages. The reference is EvoPilot's application URI, not a Pi Durable URI.

`agent/subagents.ts` supplies configurable profiles and the native parent metadata document. Profile capabilities determine the extensions/tools available to a child; read-only profiles omit writing, execution, and coding extensions. Child workspaces are separated by a stable request hash under the project's `.evopilot/subagents/` directory.

No Pi Durable core patch or version upgrade was needed. The source remains the pinned package artifact; these changes compose its public APIs from the application runtime.

## Subagent source comparison and retained boundaries

The following sources were fetched at immutable revisions on 2026-12-01 and compared with the implemented native child path. This is a mechanism adaptation, not a verbatim source port or an installation of either upstream runtime.

| Source | Pin and reviewed files | Actual adaptation / exclusion |
|---|---|---|
| nicobailon/pi-subagents, MIT, copyright Nico Bailon | `bee7e4b9e30f787282a0a95d39ea52ba4464bc4c`; [agent definitions and capability ceilings](https://github.com/nicobailon/pi-subagents/blob/bee7e4b9e30f787282a0a95d39ea52ba4464bc4c/docs/agents.md), root `LICENSE` | Profile instructions, allowed tools, context policy, and required child guards informed the comparison. EvoPilot uses server-owned `SubagentProfile` configuration and always installs policy/resource/context extensions in children. Read-only roles omit mutating extensions. It does not import external CLI runners, Gist session sharing, self-refinement, remote machine placement, or a second async run supervisor. |
| can1357/oh-my-pi, MIT, copyrights Mario Zechner, Can Bölük, Stencil Labs | `211e18d957be349158ed292719b819474d1ee6c1`; [output-manager.ts](https://github.com/can1357/oh-my-pi/blob/211e18d957be349158ed292719b819474d1ee6c1/packages/coding-agent/src/task/output-manager.ts), [discovery.ts](https://github.com/can1357/oh-my-pi/blob/211e18d957be349158ed292719b819474d1ee6c1/packages/coding-agent/src/task/discovery.ts), root `LICENSE` | Reviewed unique resumed output allocation and layered agent discovery. Native Pi conversation IDs and SHA-256 request workspace names supply EvoPilot's collision boundary; persisted child metadata and idempotent native submission supply resume identity. Profiles are configured in YAML rather than importing OMP's Bun/config/plugin discovery dependencies. This excludes its terminal UI, cross-instance messaging and subprocess agent executor. |

Structured child delivery is checked at the model-output boundary: `subagentResult()` parses a JSON object and requires the configured profile fields. A plain-text, missing-field or extra-field answer is recorded as a failed contract with the raw answer and explicit error; it is never marked successful just because the native inference finished. Valid structured results remain alongside the native answer reference in the child projection. This schema check establishes format, not scientific truth.

Focused regression: `node --experimental-transform-types --test --test-name-pattern="violates its profile result|completed background children|Pi child conversations" tests/agent-runtime.test.ts` passed 3/3 after the malformed-result case first reproduced an incorrect `succeeded` status. No live model was used for these engineering checks.

## Python REPL source comparison and retained boundaries

The implementation was compared with `can1357/oh-my-pi` at `211e18d957be349158ed292719b819474d1ee6c1`; reviewed files were `packages/coding-agent/src/eval/py/kernel.ts`, `packages/coding-agent/src/eval/py/executor.ts`, `packages/coding-agent/src/eval/py/runner.py`, and the root `LICENSE` (MIT; copyrights Mario Zechner, Can Bölük, and Stencil Labs, Inc.). The pinned kernel uses one subprocess per session/cwd/interpreter tuple, an NDJSON stdin/stdout protocol, per-cell request IDs, a persistent namespace, reset and exit messages, and dedicated protocol descriptors so user output does not corrupt control frames.

EvoPilot's smaller `agent/python-repl.ts` and `agent/python-repl-runner.py` adapt only retained namespace execution, reset/close, request serialization, timeouts, and stdout/stderr framing. The runner uses a duplicated private protocol descriptor and per-cell temporary files behind redirected fd 1/2 to capture Python and child-process output without mixing it into NDJSON. Each submitted cell is saved through the configured `ExecutionEnv` to `.evopilot/python-repl/<conversation>/<task>.py`; later cells can depend on variables created by earlier cells, so a formal result still needs an ordered reproducible script. Pi/server restart does not restore in-memory variables.

The runtime enables this subprocess only when `execution.mode` is `trusted-dedicated`, which is the same trusted OS-account boundary used for arbitrary Bash. The current `ExecutionEnv.exec()` API is one-shot; Docker mode creates and removes a container per command, so it cannot host this retained process. `disabled` and `docker` therefore report an explicit unavailable error and never fall back to host execution. This adaptation does not import OMP's IPython magics, package installers, kernel tool bridge, async task executor, or session registry, and it does not claim additional OS isolation or memory recovery.

Final focused checks: the native Harness REPL lifecycle smoke passed 1/1 (retained variables, Python/fd/subprocess output, saved cells, reset and close); `tests/python-repl.test.ts` passed 1/1 (timeout terminates the kernel before a fresh namespace). Both process-tree checks passed with approved elevated Windows execution; the restricted shell denied `taskkill`, and that failed run is not counted as passing. The old test processes were cleaned up. `npm run typecheck` passed. `EVOPILOT_PYTHON` can select an existing scientific interpreter; no Python environment is installed or upgraded automatically.
