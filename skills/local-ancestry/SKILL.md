---
name: local-ancestry
description: Infer local ancestry with Loter from phased haplotypes and matched reference panels, and report uncertainty and model limits.
license: MIT
---

# Local ancestry with Loter

This skill adapts the Loter v1.0.1 two-source tutorial at commit `5c913544c3e62f4ab553fe9ca4d777e86943f22b`. The source, MIT notice, and adaptation record are in `references/`. The local helper reads prepared NumPy arrays and invokes Loter; it does not convert or phase VCFs.

## Data contract before inference

- Phase the admixed and reference genotypes, and use the same genome build, variant set, SNP order, allele coding, and chromosome boundaries. Do not concatenate chromosome ends as if adjacent.
- Prepare one reference haplotype matrix per ancestral source and one target matrix. Matrices are `(haplotypes, SNPs)`; each row is one haplotype. The helper expects complete biallelic allele calls encoded as 0 or 1. `.npy` has no variant identifiers, so preserve a variant-order file or checksum with each matrix and verify exact SNP order before running; the helper can check column counts but cannot check variant identity.
- Use reference populations as explicit proxies, not literal ancestral populations. Evaluate alternative sources and admixture scenarios; close reference-target relationships and absent ancestral variation can distort assignment.
- Loter's `loter_smooth` combines bagging with a phase-correction smoothing step designed for diploid data. Its phase correction is not appropriate to treat polyploid data as diploid. The method tutorial's phase correction example is for two sources; do not interpret its output as multi-source phase-corrected ancestry.
- Local ancestry labels are indices into the ordered reference list: `0` is the first source and `1` the second. They are not population names or posterior probabilities.

## Run the two-source helper

Install Loter v1.0.1 plus NumPy. Loter's upstream installation notes say Linux 64-bit wheels are precompiled; other systems may need a C++ compiler, BLAS/LAPACK, and OpenMP. On systems without OpenMP, the upstream install guide describes a no-OpenMP build. Use a tested environment and record its exact package versions.

Save each matrix as `.npy` with NumPy's standard format, then run:

```sh
python skills/local-ancestry/scripts/loter_two_source.py \
  ref_farmer.npy ref_hunter_gatherer.npy target_haplotypes.npy ancestry.npy --threads 1
```

The smoothing parameters mirror the upstream tutorial: `range_lambda=np.arange(1.5, 5.5, 0.5)`, `threshold=0.90`, `rate_vote=0.5`, and `nb_bagging=20`. `--threads` defaults to 1 to fit shared CPU allocations; increase it only when that many cores are assigned. The range, phase smoothing, vote threshold, and bagging count affect model behavior. Change them only as a documented sensitivity analysis. The helper writes an ancestry-index matrix and a JSON sidecar with input paths, run parameters, and software versions.

This command returns assignments, not calibrated probabilities. Summarize tract lengths only after phasing and genetic-map quality checks; uncertainty in map, reference panel, and ancestry model can be larger than the helper's output format expresses. No real population panel or result is included here.
