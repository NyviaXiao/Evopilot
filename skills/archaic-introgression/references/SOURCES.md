# Source and adaptation record

| Source | Pin, file, license | Material used |
|---|---|---|
| browning-lab/sprime | Commit [`5ff0e15c8bb1993c94a0d28dd166251b1be31bbe`](https://github.com/browning-lab/sprime/tree/5ff0e15c8bb1993c94a0d28dd166251b1be31bbe); `README.md`, `src/sprime/SMain.java`; root Apache-2.0 | Adapted documented input contract, principal options, output-prefix behavior, version and method limitations. `scripts/run_sprime.sh` is a locally written process wrapper, not copied Java code. No jar, data, or upstream tests included. |
| Browning et al. (2018) | [Cell 173:53–61, DOI 10.1016/j.cell.2018.02.031](https://doi.org/10.1016/j.cell.2018.02.031) | Method citation for SPrime; no paper text or data reproduced. |

The SPrime source's `net/sf/samtools/` subtree carries a distinct Broad MIT notice. No files from that subtree are included. Apache license text for the reviewed root source is retained in `LICENSE`.
