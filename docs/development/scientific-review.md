# Scientific services review

Reviewed the requirements in sections 6, 8, 11 and 18 of `EvoPilot_3.0_Codex_开发执行方案.md`, plus the dataset inspectors, provenance services, literature boundary, skills attribution and benchmark fixture.

## Findings and changes

- Dataset versions used only file size and modification time. A same-size rewrite with the original timestamp could reuse an old dataset record. Dataset versions now use SHA-256 content fingerprints; PLINK fingerprints combine the BED, BIM and FAM files. The regression test restores the prior timestamp after rewriting the file and confirms the version changes.
- Artifact provenance now records SHA-256 fingerprints for declared file inputs and labels when they were observed (`identityObservedAt: artifact_registration`). Non-file inputs are explicitly marked `not_hashed_non_file`. Hashing is streamed and uses bounded memory, while the bytes read and elapsed time still scale with the input size.
- VCF header inspection now stops counting bytes at the complete `#CHROM` sample header, and rejects an oversized header before `readline` can accumulate a single giant line. Large data records after the header do not consume the header budget.
- JSON result validation rejects files above 16 MiB before reading them into memory. Europe PMC search responses are capped at 2 MiB; full text is capped at 120,000 bytes and the response stream is cancelled once that limit is reached.
- The benchmark now includes the boundary regressions and names the remaining parking limitation as live-model/full-restart coverage. Synthetic VCF output remains explicitly labeled as a fixture and `scientific_conclusion` remains `not_assessed`.

## Scientific claims and permissions

File validation reports file integrity and format checks only; it does not establish scientific correctness. VCF inspection reads the header rather than validating all variant records. The PCA smoke analysis runs real NumPy computation on the bundled synthetic fixture; it is not a general analysis pipeline or evidence of biological inference.

Input hashes are captured when an artifact is registered after execution. They do not prove that the input bytes were unchanged from job start through job completion. Code hashes cover script paths present in the execution arguments, not every imported module or installed dependency. Automatic artifact reuse remains disabled. These records therefore improve provenance without claiming a complete reproducible execution snapshot.

Workspace path checks constrain service-mediated file access. They are not process isolation: execution remains arbitrary child-process code, and CPU enforcement is cooperative while memory, filesystem and network enforcement are unsupported on this host. Do not describe those limits as a sandbox.

`skills/SOURCES.md` and `skills/population-structure/references/SOURCES.md` pin the ClawBio source commit, describe the adaptation and retain its MIT license. The BioMate PCA skill and license are documented as reviewed but not imported. Two other upstream fetches remain unverified due to recorded network failures; this review did not change that attribution record.

## Verification evidence

- `node --experimental-transform-types --test tests/scientific-review.test.ts tests/scientific-services.test.ts tests/scientific.test.ts`: 12 passed.
- `npm run typecheck`: passed after the in-progress browser test type annotation was fixed by its owner.
- `npm run benchmark -- work/scientific-review-final` with the required Windows process-tree permission: 9 of 9 cases passed. Under the default restricted context, the unrelated cancellation case was denied by `taskkill /T /F`; that was an environment permission boundary, not evidence of a cancellation race.
- The benchmark's synthetic PCA case passed. Live model calls, live literature retrieval, Linux resource enforcement and GNU Parallel resume remain unverified; the current host lacks configured live-model credentials, Linux enforcement and GNU Parallel.
