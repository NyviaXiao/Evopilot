---
name: population-structure
description: Choose, execute and interpret LD-aware PCA of population genotype data, with cohort and reference checks.
---

# Population structure and PCA

Adapted from ClawBio `claw-ancestry-pca`, Manuel Corpas, MIT. See `references/SOURCES.md` and `references/LICENSE` for the pinned source and changes.

Use this for exploratory structure, sample outliers and cohort/reference comparisons. PCA alone does not establish ancestry proportions or demographic history.

1. Inspect dataset and environment first. Confirm reference genome, sample labels, genotype ploidy, missingness, ascertainment and relatedness. Unknown build stays unknown; ask before combining builds.
2. Prefer installed PLINK/bcftools. Read the installed version's help before choosing flags. Do not overwrite the original VCF/PLINK input. Record QC thresholds and exclusions.
3. Remove or account for close relatives and LD. Select biallelic variants and meaningful missingness/MAF thresholds; LD pruning and long-range LD exclusions depend on organism and question, not a universal preset.
4. If a reference is scientifically needed, confirm permission and compatibility, align variants/alleles and distinguish reference from study samples. No reference panel is bundled with EvoPilot; do not invent SGDP availability or use an upstream precomputed demo as new results.
5. Run PCA with a recorded command and environment. Use an interactive execution for small checks or `submit_job` for long work, with native thread counts within the approved allocation. `wait_job` parks the Agent rather than polling a model.
6. Independently check sample count, IDs, coordinate dimensions, finite values, eigenvalue ordering and excluded variants. Save eigenvectors, eigenvalues, plots and reproducible scripts as artifacts.
7. Explain PCs from the observed data. Axis orientation is arbitrary; batch effects, relatives and sampling imbalance may dominate. Avoid fixed continental labels or interpreting clusters as discrete biological races.

Small smoke example: `benchmarks/analyze.py` runs only the clearly labeled synthetic fixture. It is a test of execution/plots, not a validated general analysis pipeline.
