# Native subagent lifecycle and upstream boundaries

## Fixed upstream runtime

EvoPilot uses the locked `@earendil-works/pi-durable` 1.7.0 artifact. Its installed `package.json` identifies the upstream repository as `https://github.com/earendil-works/pi`, package directory `packages/durable`, and license MIT. The corresponding declarations and implementation are in `node_modules/@earendil-works/pi-durable/dist/harness/` and `dist/types.d.ts`; the package ships source maps with the original TypeScript sources.

The implementation relies on these native facilities:

- `Harness` transactions create conversations, fork at a committed `EntryId`, configure agents, write conversation documents, and create durable tasks. A forked child, its `SessionBindingDoc`, initial `ResearchStateDoc`, parent child record, and submission signal task are created in one commit.
- Native child submissions carry a stable `requestId` and `notify: { taskId, key }`. Pi delivers the built-in `SubmissionSettled` signal when the submission settles, including the completion-before-wait case. The signal task is durable and survives process restart.
- A model-side `subagent_wait` creates a Pi task owned by the active tool task and returns Pi's native wait park against that task. It does not hold the tool executor open while awaiting a child. The public service wait endpoint uses the native `Submission.wait()` API.
- `Conversation.abort()` and `Harness.abortSubmission()` cancel native Pi work. This is separate from scientific jobs submitted to external execution services; canceling a child does not claim those jobs stopped.
- `Agent.maxTurns` is passed through to Pi Durable. It bounds model turns, not token usage or independently submitted scientific work.

EvoPilot does not add a second scheduler or task database. `agent/subagents.ts` contains profile and parent-document schemas; `agent/extensions/subagent.ts` adapts native Pi lifecycle operations to the model tools and runtime service. The tools `subagent`, `subagent_list`, `subagent_get`, `subagent_wait`, `subagent_collect`, and `subagent_cancel` are part of the registered extension, so Code Mode's nested tool calls see the same registered operations and runtime policy. The default literature profile uses Fresh, analysis uses Selective, and reviewer can choose Fresh or Selective. Child profiles do not receive the delegation extension; nested delegation is intentionally disabled.

## Persisted policy and recovery

Every child gets a `SessionBindingDoc` in the child-creation transaction. On every request the existing context, memory, and resource extensions load this persisted binding using Pi's actual conversation ID. The binding supplies project and session ownership, parent ID, explicit task, capabilities, read-only mode, memory scopes, resource refs, and history policy. The subagent service never derives identity from a workspace path.

- **Fresh** starts a new Pi conversation with the explicit task and caller-authorized references only. Its initial state contains no parent research objective or decisions. Automatic memory injection is disabled. Resource access is explicit and limited to authorized refs.
- **Selective** starts a new conversation and copies only the selected research-state fields. It does not copy parent transcript history.
- **Fork** uses Pi's native fork at the latest committed parent user entry and copies only the selected state. Its resource and capability policy remains within the parent's grants.
- In all modes, capabilities are the profile/parent intersection, memory scopes cannot expand, and parent read-only policy is inherited. `maxTurns` and output field types come from the selected server-configured profile.

The stable request ID is checked and recorded in the parent's document in the same transaction that creates a child. Native submission request IDs provide a second idempotency boundary. Reusing a request ID with different profile, task, mode, context mode, or refs returns a conflict. Startup recovery repairs legacy child bindings from the persisted parent binding and configured profile, reattaches to native submissions, and restores notifications before the harness resumes. Missing profiles fail visibly instead of inheriting broad defaults. A legacy queued submission may predate Pi's `notify` field and the fixed 1.7.0 API cannot add a notification to an existing submission; only that compatibility path uses a Pi Durable task that checks status every five seconds while queued, then switches to native child-task waiting after placement. New child submissions always use `SubmissionSettled` and do not poll.

Child results must be JSON objects with exactly the configured profile fields and their declared primitive/array/object types. Reference arrays are checked through the shared resource reader against actual project records and the persisted child policy. An inaccessible or missing reference marks the result failed; unexpected reader or I/O failures still propagate. Persisted terminal results are not reinterpreted on each list call against a newer profile schema. New checked results carry `resultValidated: true`; historical terminal results retain their original schema and status without receiving that marker. The native transcript is not copied into the parent chat; lifecycle status and validated structured results are emitted through subagent events.

## Profile and source review

The profile approach was compared with the fixed MIT sources already documented in [`runtime.md`](./runtime.md): nicobailon/pi-subagents at `bee7e4b9e30f787282a0a95d39ea52ba4464bc4c` (`docs/agents.md`, root `LICENSE`) and can1357/oh-my-pi at `211e18d957be349158ed292719b819474d1ee6c1` (`output-manager.ts`, `discovery.ts`, root `LICENSE`). Their agent capability ceilings and collision-resistant resumed-work identity informed the review. EvoPilot retains its own YAML-configured profiles, Pi conversation IDs, stable request hashes, and native submissions. It does not import either project's executor, discovery runtime, or scheduler.

## Focused verification

`tests/core-subagent.test.ts` uses Pi Durable's deterministic provider and SQLite Harness to exercise Fresh/Selective/Fork history, result typing and ref authorization, same-project cross-session binding, duplicate fork idempotency, restart recovery, native wait parking, and actual runtime read-only Tool Search/Code Mode behavior. The runtime fixture also exercises `maxTurns: 1` exhaustion. No live model or broad benchmark is used.
