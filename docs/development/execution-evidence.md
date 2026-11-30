# Execution and Registry Evidence

## Registry

`Registry(dataDir)` opens `dataDir/evopilot.sqlite` with Node 24's `node:sqlite`. It persists projects, sessions, datasets, artifacts, evidence, research state, events, jobs, and the completion outbox. Project workspaces are created under `dataDir/workspaces/<project-id>`.

Workspace path resolution canonicalizes the project root and existing path components, then rejects paths that escape through `..` or a symlink. This protects the declared cwd, input, and output paths. It is path validation, not a process sandbox.

## Execution

`ExecutionService` persists a stable job ID and execution spec before launching a detached Node worker. The worker launches the requested command, writes stdout and stderr to the job log, writes an atomic exit receipt, and commits terminal state plus its completion event to SQLite. The full log stays on disk; the API returns its last 64 KiB with an explicit truncation prefix when it is longer. Reusing an idempotency key with a different spec fails. Reconciliation reattaches to a live worker, consumes a receipt, or records `unknown` without relaunching a process whose outcome cannot be established.

Call `reconcile()` when the application starts and supply an `onComplete(event)` callback to deliver pending completion events to the runtime. The callback can be synchronous or return a promise. The outbox is marked delivered after the callback completes; callback delivery can repeat after a crash, so runtime signal handling should be idempotent by event ID.

Windows cancellation uses `taskkill /T /F`; POSIX cancellation signals the detached process group and escalates to `SIGKILL` after one second. Cancellation waits for the worker to close its SQLite connection before returning.

## Resource and isolation limits

The adapter accepts positive integer CPU allocations up to `availableParallelism()` and caps the total requested allocations for pending and running jobs. It sets `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS`, `MKL_NUM_THREADS`, and `NUMEXPR_NUM_THREADS` for cooperative programs. These are scheduling and thread hints, not a hard CPU limit.

`memoryMb` requests are rejected because this adapter does not enforce memory limits. Filesystem and network isolation are unsupported. Command execution is therefore for a trusted host environment; validating declared workspace paths does not prevent a command from accessing other files or the network.

## Verification

On 2026-12-01, the following Windows process-control run passed: `node --experimental-strip-types --test tests/execution-registry.test.ts tests/execution-service.test.ts tests/recovery.test.ts` — 6 tests passed, 0 failed. Coverage includes SQLite persistence, symlink traversal rejection, detached/idempotent execution, log and receipt persistence, restart recovery and outbox delivery, CPU allocation and explicit memory-limit rejection, and process-tree cancellation. After adding the 64 KiB log response cap, the focused detached execution/log test passed again.
