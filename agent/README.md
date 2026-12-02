# EvoPilot Agent Runtime

EvoPilot uses the upstream Pi Durable harness for model turns, conversation storage, tool execution, child conversations, and durable waiting. The runtime does not implement a separate agent loop.

## Dependency

The runtime is pinned to `@earendil-works/pi-durable` **1.7.0** (`MIT`), with the matching `@earendil-works/chord`, `@earendil-works/pi-ai`, and `@earendil-works/pi-schema` **1.7.0** packages. The durable package is recorded in `package-lock.json` with npm integrity `sha512-qL9PlFfXrirBNt7QR2bjZfviN6ZVcsGTHEqaj6U4Lxqqx9Vtth7LyIuGNlG2chDKMr3/ABamH8qZ9ggMgTGDOQ==`.

The implementation uses the package's `Harness` and SQLite storage, `Conversation.submit`/`watch`, native `ToolPark` and signals, native child conversations, `createCodingTools`, and Node execution environment. Upstream source and release information: [Pi repository](https://github.com/earendil-works/pi) and [npm package](https://www.npmjs.com/package/@earendil-works/pi-durable). Pi is an actively developed dependency; verify its release API when upgrading.

## Configuration

The bootstrap resolves `EVOPILOT_PROVIDER` and `EVOPILOT_MODEL` into an explicit runtime model. The provider must have credentials, for example `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. `createAgentRuntime()` itself does not select a model from ambient variables; callers pass `model` (or `null` to disable it). If configuration or credentials are missing, `status()` returns `ready: false` with a message; `runAgent()` fails with that message. Tests can inject Pi AI `models` and a `model` directly without live credentials.

`createAgentRuntime({ dataDir, services, ... })` opens durable state at `dataDir/agent.sqlite`. Supply persisted `{ projectId, sessionId, conversationId }` records through `sessions` before opening a runtime that may resume work, then call `start()` during bootstrap. Startup attaches native watches to restored conversations before Pi resumes interrupted tasks, so recovered assistant entries reach the application event store without an HTTP retry. Concurrent callers share one Harness open. `openSession()` creates or reconfigures a native Pi conversation and returns its numeric ID as a string for the application registry.

The main API is:

- `status()` checks the selected Pi provider, model, and auth configuration.
- `runAgent({ projectId, sessionId, conversationId, prompt, requestId?, onEvent? })` submits the turn and resolves after the durable submission completes. A stable `requestId` lets a caller reattach to an already submitted turn. Native conversation watches deliver committed `agent.update` views and assistant `chat.message` entries. These events include a stable `nativeEntryId` and are passed to `services.emit`; the application event store deduplicates by that source ID. During a live turn, `onEvent` receives the same `{ type, data }` events.
- `signalJobComplete(jobId)` checks the persisted job and delivers the matching native Pi signal to parked `wait_job` tasks. `wait_job` parks a durable tool task instead of repeatedly polling from the model.
- `contextControl({ conversationId, action: 'compact' | 'reset' })` calls Pi's native conversation methods.
- `listSubagents`, `getSubagent`, `waitSubagents`, `cancelSubagent`, and `collectSubagent` query the parent's native child records and submissions; `delegateSubagent` accepts stable request IDs and explicit resource references. Model tools expose the same operations, with native task parking for waits. Cancellation of a child does not cancel independent scientific jobs.
- `listSkills`, `readSkill`, `readSkillResource`, `readMemory`, and `saveMemory` expose the same workspace resources used by agent tools.

## Tools and workspace context

The runtime exposes scientific dataset/environment inspection, job submission and status/log/cancel tools, artifact inspection and validation, literature search/read, skills, project memory, and the `subagent` tool. Child work uses native Pi child conversations with `literature`, `analysis`, or `reviewer` profiles; child conversations do not receive the `subagent` tool, so delegation is one level deep. Reviewer children cannot save project memory.

Each model request builds a budgeted context from its persisted `SessionBindingDoc` policy. Required project rules and explicit task facts remain HOT; optional datasets, evidence, artifacts, jobs, skills, and memory are selected by relevance and authorization. Fresh children receive the explicit task and references without automatic parent research-state or memory injection. Selective children receive relevant state; Fork uses a native historical branch while preserving the child's tool and resource policy. A blind review requires Fresh history and an appropriately restricted capability profile. Profile `outputFieldTypes` defines the actual result schema; optional `maxTurns` is enforced by the native agent. Delegation remains one level deep.

Skills are indexed from the repository `skills/` directory (or `skillsRoot`) and `<workspace>/skills`; a project skill with the same name overrides the repository skill. Full instructions and referenced files are loaded on demand. Project memory remains authoritative Markdown with a derived SQLite FTS5/BM25 index and optional configured embeddings/RRF. Search returns stable IDs, scopes, provenance, and line ranges; model tools provide search/get/save/update/delete. Explicit corrections retain addressable history which ordinary search excludes. The compatibility `saveMemory` API still appends legacy `MEMORY.md` content.

Large tool output is offloaded in full above the inline threshold, with a preview and stable `tool-result://` reference. `read_resource` resolves real Dataset/Evidence/Artifact/Job/Memory/Skill/ResearchState and tool-output resources through the same ownership checks used by the application. Continue pages with the returned `nextOffset`; tool-output offsets use UTF-8 byte boundaries. Safe request pruning replaces superseded file-read bodies with full read-back references while leaving native history intact. Token budgets are estimates; provider usage remains a separate fact.

`runtime.ts` composes the native Harness and existing domain tools. `extensions/context.ts`, `memory.ts`, `subagent.ts`, `policy.ts`, and `tool-output.ts` own their actual native lifecycle hooks/tools. `resource-reader.ts` resolves authorized resources, while `session-binding.ts` preserves project/session/parent identity independently of workspace paths. Automatic and manual compaction use the native compaction task. The memory hook only extracts explicit root-conversation user requests to remember durable facts; it does not bulk-copy summaries or job state and does not run an extra model loop.

## Host execution boundary

Pi's `NodeExecutionEnv` runs code with the server process's operating-system permissions; it is **not a sandbox** and provides no process or resource isolation. Runtime coding tools are disabled by default. Direct runtime callers must explicitly set `allowHostExecution: true`; the bootstrap enables it only when its explicit option or `EVOPILOT_ALLOW_HOST_EXECUTION=true` setting allows it. Scientific `submit_job` calls go through the application's execution service and its own command policy; disabling Pi coding tools does not disable that service.

## Verification

Run the runtime and resource tests without an LLM key:

```powershell
node --experimental-transform-types --test tests/agent-resources.test.ts tests/agent-runtime.test.ts
```

Those tests use Pi AI's faux provider for model turns and exercise persisted conversations, native parking/signal recovery, child conversations, context reset, skills, memory, and unconfigured-model readiness. They do not verify any live provider/model acceptance or scientific result.
