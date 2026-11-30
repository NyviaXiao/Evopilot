# EvoPilot Agent Runtime

EvoPilot uses the upstream Pi Durable harness for model turns, conversation storage, tool execution, child conversations, and durable waiting. The runtime does not implement a separate agent loop.

## Dependency

The runtime is pinned to `@earendil-works/pi-durable` **1.7.0** (`MIT`), with the matching `@earendil-works/chord`, `@earendil-works/pi-ai`, and `@earendil-works/pi-schema` **1.7.0** packages. The durable package is recorded in `package-lock.json` with npm integrity `sha512-qL9PlFfXrirBNt7QR2bjZfviN6ZVcsGTHEqaj6U4Lxqqx9Vtth7LyIuGNlG2chDKMr3/ABamH8qZ9ggMgTGDOQ==`.

The implementation uses the package's `Harness` and SQLite storage, `Conversation.submit`/`watch`, native `ToolPark` and signals, child-owned conversations, `createCodingTools`, and Node execution environment. Upstream source and release information: [Pi repository](https://github.com/earendil-works/pi) and [npm package](https://www.npmjs.com/package/@earendil-works/pi-durable). Pi is an actively developed dependency; verify its release API when upgrading.

## Configuration

The bootstrap resolves `EVOPILOT_PROVIDER` and `EVOPILOT_MODEL` into an explicit runtime model. The provider must have credentials, for example `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`. `createAgentRuntime()` itself does not select a model from ambient variables; callers pass `model` (or `null` to disable it). If configuration or credentials are missing, `status()` returns `ready: false` with a message; `runAgent()` fails with that message. Tests can inject Pi AI `models` and a `model` directly without live credentials.

`createAgentRuntime({ dataDir, services, ... })` opens durable state at `dataDir/agent.sqlite`. Supply persisted `{ projectId, sessionId, conversationId }` records through `sessions` before opening a runtime that may resume work, then call `start()` during bootstrap. Startup attaches native watches to restored conversations before Pi resumes interrupted tasks, so recovered assistant entries reach the application event store without an HTTP retry. Concurrent callers share one Harness open. `openSession()` creates or reconfigures a native Pi conversation and returns its numeric ID as a string for the application registry.

The main API is:

- `status()` checks the selected Pi provider, model, and auth configuration.
- `runAgent({ projectId, sessionId, conversationId, prompt, requestId?, onEvent? })` submits the turn and resolves after the durable submission completes. A stable `requestId` lets a caller reattach to an already submitted turn. Native conversation watches deliver committed `agent.update` views and assistant `chat.message` entries. These events include a stable `nativeEntryId` and are passed to `services.emit`; the application event store deduplicates by that source ID. During a live turn, `onEvent` receives the same `{ type, data }` events.
- `signalJobComplete(jobId)` checks the persisted job and delivers the matching native Pi signal to parked `wait_job` tasks. `wait_job` parks a durable tool task instead of repeatedly polling from the model.
- `contextControl({ conversationId, action: 'compact' | 'reset' })` calls Pi's native conversation methods.
- `listSkills`, `readSkill`, `readSkillResource`, `readMemory`, and `saveMemory` expose the same workspace resources used by agent tools.

## Tools and workspace context

The runtime exposes scientific dataset/environment inspection, job submission and status/log/cancel tools, artifact inspection and validation, literature search/read, skills, project memory, and the `subagent` tool. Child work uses native Pi child conversations with `literature`, `analysis`, or `reviewer` profiles; child conversations do not receive the `subagent` tool, so delegation is one level deep. Reviewer children cannot save project memory.

Each turn receives the latest user task, workspace, optional persisted research state and active jobs, recent artifacts, available skill descriptions, and matching Markdown memory lines. Skills are indexed from the repository `skills/` directory (or `skillsRoot`) and `<workspace>/skills`; a project skill with the same name overrides the repository skill. Only skill metadata is indexed initially; `read_skill` loads the full `SKILL.md`, and `read_skill_resource` loads referenced files on demand. Project memory is stored as Markdown under `<workspace>/memory/`; `saveMemory` appends to `MEMORY.md`.

Large tool results are capped at 24,000 characters and include a truncation marker. Context summaries have separate size limits. Memory search is line-based text matching, not a vector database or a claim that stored notes are verified facts.

## Host execution boundary

Pi's `NodeExecutionEnv` runs code with the server process's operating-system permissions; it is **not a sandbox** and provides no process or resource isolation. Runtime coding tools are disabled by default. Direct runtime callers must explicitly set `allowHostExecution: true`; the bootstrap enables it only when its explicit option or `EVOPILOT_ALLOW_HOST_EXECUTION=true` setting allows it. Scientific `submit_job` calls go through the application's execution service and its own command policy; disabling Pi coding tools does not disable that service.

## Verification

Run the runtime and resource tests without an LLM key:

```powershell
node --experimental-transform-types --test tests/agent-resources.test.ts tests/agent-runtime.test.ts
```

Those tests use Pi AI's faux provider for model turns and exercise persisted conversations, native parking/signal recovery, child conversations, context reset, skills, memory, and unconfigured-model readiness. They do not verify any live provider/model acceptance or scientific result.
