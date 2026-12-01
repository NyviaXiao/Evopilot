---
name: population-history-gene-flow
description: Select and interpret f-statistics, D-statistics, admixture graphs, and demographic models for population history and gene flow.
license: MIT
---

# Population history and gene flow

Adapted from GPTomics/bioSkills `population-genetics/population-structure/SKILL.md` and `usage-guide.md` at the reviewed `d91ed3d` snapshot. The source and its license are recorded in `references/SOURCES.md`; the original MIT notice is retained. This guide is method content, not a validated end-to-end pipeline.

## Choose a test that matches the claim

| Question | Starting method | What the result can support |
|---|---|---|
| Is target C consistent with admixture from A and B? | `f3(C; A, B)` with block jackknife | A significantly negative value supports admixture; a non-negative value does not rule it out because drift in C can mask the signal. |
| Does the quartet depart from a simple tree? | `f4` or D / ABBA-BABA with block jackknife | A non-zero result supports asymmetry, not a uniquely dated or directed introgression event. Ancient structure and other tree violations can produce it. |
| Which trios show asymmetry across a sampled tree? | Dsuite `Dtrios`, then `Fbranch` | A tree-aware summary of tested trios; results remain conditional on taxon sampling, tree, SNP set, and block design. |
| What mixture proportions fit a specified source/outgroup set? | qpAdm / `admixr::qpadm` | Compatibility with the chosen model and references, not proof that the sources are literal ancestral populations. Test alternative valid right-population sets. |
| Which graph explains frequency covariance? | qpGraph or TreeMix | A candidate graph among those considered; report rejected alternatives and residuals instead of calling a single graph uniquely true. |
| What demographic parameters generated the data under an explicit model? | dadi, moments, or fastsimcoal2 | Parameter estimates conditional on model, mutation rate, generation time, SFS construction, and optimization. Compare model fit and multiple independent starts. |

## Input and uncertainty gates

1. Verify genome build, allele coding, sample identities, population labels, relatedness handling, SNP ascertainment, missingness, and LD treatment. Keep a reproducible population-to-sample map.
2. Harmonize the same variant set and allele orientation across populations. For ancient DNA, document transition handling, damage filters, pseudo-haploid calls, contamination checks, and coverage differences.
3. Use a block jackknife that respects linkage. Do not estimate standard errors by treating linked SNPs as independent. Record block definition and number of usable blocks.
4. Report the point estimate, standard error, Z score, block scheme, sample counts, SNP count, and all population labels. A bare D/f-statistic is not a significance result.
5. Treat `|Z| > 3` as a commonly used screening convention, not a universal threshold; control the family of tests when scanning many quartets or windows.
6. Preserve negative per-site FST contributions when aggregating FST. For Hudson FST, sum numerators and divide by summed denominators; never average per-site ratios.

## Example: block-jackknife tests with admixr

The example follows the upstream skill's `admixr` calling pattern. Input must already be converted to an EIGENSTRAT fileset with consistent populations; commands and wrapper signatures must be checked against the installed versions.

```r
library(admixr)
dat <- eigenstrat("study")

# Negative f3 is evidence for admixture; non-negative is inconclusive.
f3_result <- f3(A = "SourceA", B = "SourceB", C = "Target", data = dat)

# D is a tree-asymmetry test; it does not date or orient gene flow by itself.
d_result <- d(W = "Outgroup", X = "SourceA", Y = "SourceB", Z = "Target", data = dat)

print(f3_result)
print(d_result)
```

Do not report the example's labels or thresholds as results. Confirm the result object includes the intended block-jackknife standard error and populations before interpretation.

## Introgression is a multi-evidence inference

For archaic or interspecies introgression, combine an appropriate f/D test with evidence that distinguishes alternatives: ancestry-tract length or admixture-LD decay, local haplotype or genealogical evidence, model comparison, and sensitivity to reference/outgroup choice. A D-statistic alone cannot distinguish introgression from all forms of ancient structure. Sprime, S*, admixfrog, and local-ancestry tools require their own source, data, software, and license review before being called migrated or validated here.

## Record with the result

Save the input fileset identity and checksum, sample/population map, software versions, full command or script, model and population sets, SNP filters, genetic map/block definition, random seeds, optimizer starts, logs, and output tables. Use a separate evidence record for each paper or method source; do not infer a DOI from a software or method name.
