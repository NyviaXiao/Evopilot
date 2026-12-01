# Execution and scientific foundation

Reviewed 2026-12-01. This note separates upstream evidence, EvoPilot adaptations, and behavior that remains unverified in this host.

## Source evidence and migration boundary

| Source | Revision and license | Evidence reviewed | Use in EvoPilot |
|---|---|---|---|
| OpenClaw | `v2026.10.8`, MIT | [`src/agents/bash-process-registry.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/src/agents/bash-process-registry.ts), [`src/process/supervisor/types.ts`](https://github.com/openclaw/openclaw/blob/v2026.10.8/src/process/supervisor/types.ts), [`docs/tools/exec.md`](https://github.com/openclaw/openclaw/blob/v2026.10.8/docs/tools/exec.md) | Reviewed its actual process-session lifecycle, bounded output retention, process ownership boundary, and cancellation/reconnect behavior. EvoPilot keeps its own detached worker, SQLite Job/Receipt/Outbox, and container backend. No OpenClaw source was copied; this is a mechanism adaptation, not a source port. |
| PLINK 2 | Official documentation, checked 2026-12-01 | [PGEN input and companion files](https://www.cog-genomics.org/plink/2.0/input), [PGEN header information](https://www.cog-genomics.org/plink/2.0/basic_stats#pgen-info) | The inspector uses PLINK 2's supported `--pfile`/`vzs` inputs and `--pgen-info` report for binary PGEN metadata. EvoPilot does not implement the PGEN binary format. |

The selected OpenClaw source shows an in-memory process registry and delegates raw process ownership to its supervisor; it is not treated as a durable database or a drop-in scientific worker. The later Linux durable-process behavior documented on OpenClaw's moving `main` branch was not used as a pinned dependency or claimed as implemented here.

## Execution contract

`ExecutionService` preserves the existing detached `worker.ts`, SQLite Job identity, log and receipt files, completion event, and Outbox. A one-second reconciliation timer supplements `fs.watch`; failed completion delivery records its error and is retried. A pending Job with no recorded worker PID is allowed a bounded launch window. After that, a missing or mismatched process is recorded as unknown and is never blindly relaunched. Linux process start ticks and Windows process creation time distinguish a live PID from a reused PID.

Before creating a Job, the service normalizes paths and hashes declared input files and known dataset companions, script arguments, the resolved executable, and the launch environment. The worker repeats that identity check immediately before launch and after exit. A changed or unavailable post-run identity is retained in the receipt; an exit code of zero may still mean the process completed, but does not establish complete lineage or scientific validity. Declared outputs are validated independently, so a missing output does not prevent other valid outputs from being registered. Reuse requires the same operation and input identity, validated artifact records, automatic-reuse eligibility, and unchanged output hashes.

Execution modes are explicit:

- `disabled` starts no scientific process and is the example configuration default.
- `trusted-dedicated` uses the server account and native process worker. It provides path checks and checks that configured shared roots are not writable by that account, but shell commands are not OS-sandboxed, network access is available, CPU limits are cooperative, and hard memory limits are rejected. It is not suitable as a multi-user security boundary.
- `docker` is Linux-only and requires an explicitly configured, already available image and Docker daemon. Admission captures the image ID; the worker uses that immutable ID with a read-only container root, writable project bind, read-only external binds, no network, dropped capabilities, no-new-privileges, and Docker CPU/memory limits. Shared roots that overlap the writable project are rejected. Native Pi coding tools are routed through the same container environment.

The `docker` mode has real CLI integration but has not been exercised against a live daemon in this development environment. Do not interpret the presence of this code path as deployed cgroup enforcement. Configure it through the server-owned YAML selected by `EVOPILOT_CONFIG`; the image can be set in that file or with `EVOPILOT_EXECUTION_IMAGE`.

Approval requests are persisted with a unique native task request key, exact operation JSON/hash, resolution state, and one-use consumption. The execution service validates the grant against the submitted operation before admitting it. Runtime parking and UI signal delivery are wired through Pi Durable; changing the command, arguments, resources, input/output paths, or other operation fields does not reuse that grant.

`prepareApprovalOperation()` captures the normalized operation and file identity before parking. Approval storage retains this identity separately from the stable operation hash; post-approval submission compares a fresh capture and refuses changed files. Synthetic cancellation operations use the exact Job cancellation contract rather than pretending that their command is an executable file.

Fast child processes may exit before identity lookup: only an absent Linux `/proc` entry or Windows `ArgumentException` for a gone PID returns no identity. Other errors remain explicit. The worker attaches its close listener before the lookup, writes a real exit receipt, and sends worker errors to the Job log. `ExecutionService.close()` stops new notification producers and awaits in-flight Outbox delivery before the Registry closes. Docker command cleanup runs in `finally`, including cancellation; its live-daemon behavior remains unverified here.

## Dataset and artifact lineage

`datasetCompanionPaths()` includes PLINK BED/BIM/FAM, PGEN/PVAR/PSAM and an existing PGEN index, and existing VCF/BCF indexes. Shared roots are path-resolved with symlink checks and companion files are checked too. The dataset version hashes all present companions; an immutable dataset cache is not implemented, so inspection and execution preflight may reread large files. No file copy is required.

PGEN inspection streams PSAM sample IDs and available population labels, streams plain-text PVAR metadata, and invokes `plink2 --pfile <prefix> [vzs] --pgen-info` for binary-header facts. A compressed PVAR's variant count remains unknown unless the actual tool provides it; unknown build/reference values are not inferred from the extension. Missing PLINK 2 produces an explicit inspection failure rather than fabricated metadata.

Artifact provenance records input/script/executable identity, operation parameters, verification state, output SHA-256, validation, and whether safe reuse is permitted. `executionEnvironment` records the pinned image ID when present, environment hash and override key names, resource request, and `softwareVersions: "not_measured"`; host Inspector results are separately labeled `hostEnvironment`. Environment values are not copied into artifact provenance. File-integrity validation is not a scientific conclusion.

Europe PMC Evidence retains author, publication date, cited location, and returned bibliographic metadata in a migrated `metadata_json` field. Existing rows receive `{}` and remain otherwise unchanged; missing citation fields are not synthesized.

## Focused verification and limits

Focused regression files cover input identity changes, partial output registration, approval persistence/deduplication/one-use validation, periodic Outbox retry, awaited shutdown, concurrent idempotent launch, and Evidence metadata migration. Execution-thread final results: focused execution/scientific group 15/15; recovery/launch follow-up 3/3; `npm run typecheck` passed. These groups overlap and are not an aggregate distinct-case count. The main thread also ran `tests/deep-execution-approval.test.ts` after bootstrap wiring: 2/2 passed.

Windows cancellation first hit the restricted process boundary, then passed 1/1 under approved elevated execution using `node --experimental-transform-types --test --test-name-pattern="cancellation stops the job process tree" tests/execution-service.test.ts`. The live Docker backend and PLINK 2 inspection were not runnable here because the daemon and executable are unavailable. No full benchmark or scientific quality evaluation is claimed.
