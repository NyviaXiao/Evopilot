---
name: genotype-qc
description: Prepare PLINK 2 genotype data, order core sample and variant QC checks, and produce a reproducible LD-pruned PCA input.
license: MIT
---

# Genotype quality control

Adapted from GPTomics/bioSkills `population-genetics/plink-basics` (see `references/SOURCES.md`). Use the installed PLINK 2 version and its help output; command flags and file naming differ between PLINK 1.9 and PLINK 2.

## Workflow

1. Record VCF reference build, contig naming, ploidy, phasing, sample IDs, variant representation, and the source of sample metadata. Keep the input read-only. Do not merge cohorts until genome builds and allele conventions are reconciled.
2. Convert once to PLINK 2 PGEN and retain the conversion log. Confirm the `.pgen`, `.pvar`, and `.psam` describe the intended samples and variants. Resolve duplicate or missing sample IDs explicitly; do not silently regenerate IDs.
3. Review per-sample and per-variant missingness, allele frequency, heterozygosity, sex/PAR consistency where applicable, relatedness, and Hardy-Weinberg diagnostics. Investigate outliers against batch, ancestry, ploidy, and call-rate patterns before applying thresholds. HWE filtering is usually a control-sample diagnostic, not a universal filter for admixed or selected cohorts.
4. Remove or account for close relatives before population-structure interpretation. Choose variant missingness and MAF rules for the study design. Record exclusions and the exact thresholds; there are no universal QC cutoffs.
5. For PCA, choose a documented LD-pruning window and r² after checking variant density and long-range LD. Run PCA on the retained variants, check sample order and IDs against the `.psam`, and save eigenvectors, eigenvalues, commands, logs, and software version.
6. Preserve strand/allele bookkeeping across VCF, PGEN, and reference data. PLINK 1.9 and PLINK 2 do not have identical defaults; use the correct format flags for each version and inspect conversion logs rather than guessing from file extensions.

Example PLINK 2 stages (diagnostics first; thresholds must be chosen for the dataset):

```sh
plink2 --vcf cohort.vcf.gz --make-pgen --out work/00-cohort
plink2 --pfile work/00-cohort --missing --out work/01-missingness
plink2 --pfile work/00-cohort --freq counts --out work/01-frequency
plink2 --pfile work/00-cohort --hardy midp --out work/01-hardy
plink2 --pfile work/00-cohort --indep-pairwise 200 50 0.1 --out work/02-prune
plink2 --pfile work/00-cohort --extract work/02-prune.prune.in --pca approx 20 --out work/03-pca
```

These commands are a starting point, not an automatic QC policy. Check installed-version help for each flag, inspect every output and log, and do not label PCs as ancestry proportions or demographic history.
