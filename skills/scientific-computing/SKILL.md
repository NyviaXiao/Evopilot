---
name: scientific-computing
description: Write reproducible Python/R/Shell analyses and manage bounded single-server background computation and artifacts.
---

# Reproducible scientific computing

EvoPilot-authored guidance. This is not a fixed workflow: write and revise code for the user's question.

- Inspect real installed tools and resource allocations. An environment hint or requested thread count is not a security boundary. Never claim sandboxing or hard limits that the execution backend does not enforce.
- Read large input through chunking, indexes or native tools. Do not copy reference genomes or whole matrices into conversation context. Keep raw data read-only and write scripts/logs/results within the project workspace.
- Use Python multiprocessing/joblib, R parallel libraries or software-native threading for independent tasks. Task count × threads per task must fit the allocation.
- GNU Parallel is optional installed software: use `--jobs`, `--joblog` and a stable task list. Inspect exit codes and valid outputs before `--resume` or `--resume-failed`; never infer completed scientific work just from an existing output path. Do not use SLURM.
- Long work: submit a durable job with a stable idempotency key, declared inputs, outputs, CPU request and recorded parameters. Replaying the same request must query the original Job. A changed command requires a new key.
- Await with `wait_job`; inspect actual logs and receipts. After service restart, reconcile the existing worker. A missing process with no receipt is unknown, not success; arbitrary process memory is not recoverable after machine reboot.
- Register outputs, code hashes, parameters, software versions and seed. File integrity is not scientific validation. Explicitly state what was checked and what remains uncertain.
