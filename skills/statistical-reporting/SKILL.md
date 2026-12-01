---
name: statistical-reporting
description: Choose genomic resampling units, compare mixture models, and produce an auditable statistical report with effect sizes, uncertainty and evidence.
---

# Statistical analysis and reporting

EvoPilot-authored guidance and helper, using the public package interfaces listed in `references/SOURCES.md`. This is not a copied upstream workflow. Select the estimand and study design before selecting a test.

## Establish the statistical unit

Record the target population, sampling unit, exclusions, missing-data rule, genome build, callable denominator and primary comparison. Genotypes, sites, windows and individuals are different units. Linked SNPs are not independent replicates; relatives and repeated measurements also require an appropriate grouped design. A large count of sites does not replace a sufficient number of independent samples or genomic blocks.

- For a genome-wide effect with LD, define genomic blocks using a scientifically justified map/window scheme and resample whole blocks. Preserve numerator/denominator pairs when the estimator is a ratio of sums. Averaging per-block ratios estimates a different quantity.
- For individual-level uncertainty, resample independent individuals or families as appropriate; preserve paired outcomes together. Resampling loci alone cannot estimate population-sampling uncertainty.
- A percentile bootstrap interval describes the selected resampling design. Check sensitivity to block definition and small effective sample size. It is not automatically a hypothesis-test p-value or an interval for a different study design.

The helper accepts a TSV with unique `block_id` and finite `estimate` columns. Each row must already be an appropriate independent unit. It estimates an **equally weighted mean of block estimates**, not pooled FST, f/D, diversity per callable base, or an ancestry proportion:

```sh
python skills/statistical-reporting/scripts/bootstrap_block_mean.py \
  independent_blocks.tsv results/block_mean.json \
  --resamples 2000 --confidence 0.95 --seed 20261202
```

It uses NumPy's real random generator, records input SHA-256 and parameters, and stores the result. It cannot infer independence, callability, sampling bias or a valid block size from the TSV.

## Permutation tests

Write the null hypothesis and admissible label changes first. Independent-group label exchange, within-pair swaps and broken pairings test different hypotheses; SciPy exposes these as different `permutation_type` choices. Preserve covariate strata, relatedness and linkage whenever required by the design. A pooled permutation under nonexchangeable sampling can be invalid even with many resamples. Record the statistic, alternative, permutation scheme, seed, number of resamples, exact/Monte Carlo mode, and p-value convention.

For a scan, predefine the tested family and report its size, filtering, correction method and effect sizes. Do not pick a threshold after inspecting the favored locus. Use held-out validation or a fresh analysis set when the same data selected the model or locus.

## Mixture models: name the model precisely

GMM means Gaussian mixture here. Fit explicit candidate component counts with reproducible initialization, inspect convergence, component weights/covariances and outliers, and compare models on the same observations and feature scaling. `sklearn.mixture.GaussianMixture` provides EM fitting, likelihood, AIC/BIC and posterior membership. Multiple initializations help assess local optima; a selected component count is conditional on the model and comparison rule. Mixture labels can permute across fits: align components by stated features before comparing them. Statistical components are not automatically historical populations or biological classes.

“BMM” is ambiguous. Confirm whether the analysis means a Bayesian Gaussian mixture, a beta mixture for proportions, a beta-binomial model for counts, or another model. `BayesianGaussianMixture` is a Gaussian variational model; it does not implement a beta distribution. Proportions bounded by 0/1 and allele counts with varying depth require a model that respects their support and sampling process. Keep endpoints, ascertainment, depth and dependence explicit; do not silently clip observations to fit a preferred distribution.

For each mixture analysis retain transformed features, fitting code, package version, seeds, initializations, convergence diagnostics, candidate model scores, fitted parameters and posterior assignments. Validate scientific interpretation against metadata or independent evidence rather than naming clusters from a plot alone.

## Deliver an auditable report

1. **Question and design:** estimand, samples, exclusions, unit of analysis, build and callable denominator.
2. **Methods:** software versions, exact scripts/commands, input versions, parameters, seeds, block/stratum scheme and model-selection rule.
3. **Results:** sample/variant/block counts, missingness, effect sizes with units, intervals, raw and adjusted p-values where justified, and all tested comparisons.
4. **Figures:** label axes, scales, units, groups and denominators. Explain error bars and selection filters. Preserve the plotted data and generation script alongside the image.
5. **Interpretation:** separate observations, model-conditional interpretation, alternative explanations and unsupported claims. Cite method/evidence records with DOI or stable source locations.
6. **Artifacts and checks:** link actual Job/Artifact/Evidence references; distinguish process success, file integrity, statistical checks and independent scientific review. State unavailable dependencies or unrun analyses explicitly.

Use this structure as a report outline, filling it only from inspected records and actual computation. It does not certify conclusions merely because all sections have text.
