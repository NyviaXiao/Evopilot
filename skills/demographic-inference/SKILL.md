---
name: demographic-inference
description: Infer and compare population-size histories, split times, migration, and admixture from SFS or genome-wide genealogies, with model and uncertainty checks.
license: MIT
---

# Demographic inference

Use this skill when the research question asks what population history could have generated genomic data. An inferred history is conditional on the data representation, model family, calibration, and optimization; it is not a unique reconstruction of the past.

## Choose the data representation

| Data and target | Method family | Fit for the question | Main limitation |
|---|---|---|---|
| Joint or single-population site-frequency spectrum (SFS) | fastsimcoal2, dadi, moments | Population size changes, splits, migration, and admixture under an explicit demographic model | SFS loses genomic order; linked loci make nominal likelihoods composite, and distinct histories can share an SFS |
| Genome-wide linked genealogies and coalescence rates | Relate | Population size and separation histories using shared mutations on recombining local genealogies; can include ancient samples | Requires suitable phased genotype input, recombination map, and genealogical assumptions; phasing, structure, and mutation-rate errors affect the history |
| Portable demographic specification | Demes YAML | Record and validate a model's populations, epochs, ancestry, and event parameters before running a supported inference or simulation engine | It describes a model; schema validation does not fit parameters, compare models, or infer history |

Do not equate an SFS fit, an inferred tree sequence, a Demes file, or a successful simulation with a full demographic inference. Choose a primary method from the sample design and formulate at least one biologically plausible alternative before looking at the preferred result.

## Specify the model before fitting

1. Define the sampled populations, sampling times, ploidy, and which populations are represented as proxies for historical populations. Keep observed populations separate from latent ancestral demes.
2. State the event graph: split or fusion, pulse admixture, continuous migration, size change, or some combination. Specify whether each parameter is fixed, estimated, or constrained to a range.
3. Use one time convention throughout. Record whether times are generations or years before present; conversions need a stated generation interval. Demes is a useful machine-readable format for describing this model, but it is not an inference engine.
4. Calibrate genetic time and size with explicit mutation-rate, generation-time, and ploidy assumptions. A different calibration can rescale inferred ages and effective population sizes without changing the relative fit.
5. Keep model complexity proportionate to information in the data. A migration rate, split time, bottleneck duration, and ancestral size may trade off against each other. If profiles are broad or multiple parameter combinations fit similarly, report the weakly identified combinations rather than a precise point estimate.

For example, a two-population split can be confounded with later gene flow or a shared ancestral size change. Compare a no-migration split, a split with continuous migration, and a pre-specified secondary-contact model if all are scientifically plausible. A better fit among these candidates means “best among tested models,” not “the true model.”

## SFS preparation and fitting

- Define unrelated individuals and population labels before building the SFS. Use the same build, alleles, variant filters, and callable-region definition across populations. Record per-population sample counts after missing-data filtering.
- Decide whether ancestral alleles are reliable enough to use an unfolded SFS. If polarization is uncertain, a folded SFS avoids directional errors but loses information that can distinguish some histories.
- Project each population to a declared sample size when sample counts or missingness differ. Report projection choices and excluded mass. Do not mix SNP-only counts with a sequence SFS containing invariant sites unless the likelihood and mutation scaling account for that difference.
- Model array/SNP-chip ascertainment explicitly or use data whose ascertainment can be described. Unknown discovery panels can distort the SFS and bias size, split, and migration estimates.
- Remove or account for selected regions, long-range LD, inversions, and other departures from the neutral model. SFS software's assumption of independent or composite contributions does not make linked sites independent observations.
- Search parameter space from multiple independent starts, save each run's likelihood and convergence status, and inspect whether the best result is separated from alternatives. For fastsimcoal2 this includes the expected SFS simulations and optimization; for diffusion approaches, check grid and numerical convergence too. Confirm every option and file format against the exact installed version's manual.

## Linked genealogy inference

Relate estimates local genealogies along recombining genomes and can use the resulting mutation-sharing and coalescence-rate information to estimate population-size and separation histories. Start from the tool's versioned input requirements; harmonize sample IDs, phased haplotypes, allele states, recombination map, sample ages, and population labels. For ancient samples, include ages supported by the dating record and document damage, contamination, coverage, and any transition filtering.

Inspect sensitivity to phasing, recombination maps, mutation rate, sample composition, and the assumed population grouping. Joint genealogies can capture lineage sharing that a marginal SFS omits, but inferred branches are still estimates under the tool's model. Report the time and effective-size calibration used to turn coalescence rates and branch lengths into demographic units. Relate is distributed under an academic-use license according to its official site; check the license bundled with the exact download before using it outside those terms.

## Uncertainty and model comparison

1. Separate optimization uncertainty from sampling uncertainty. Independent starts reveal local optima; they are not confidence intervals.
2. Use profile likelihood, a parametric bootstrap, or a genomic block bootstrap matched to the method and data. Resample linkage blocks, not individual linked SNPs. Carry the full data filtering and fitting procedure into every replicate.
3. Check parameter correlations and boundary estimates. A migration rate at zero, admixture proportion at an edge, or event time at a bound may invalidate a default chi-square likelihood-ratio reference. Calibrate comparisons under the null by simulation when needed.
4. Check model adequacy with residual or posterior-predictive summaries appropriate to the data representation, and test parameter recovery on simulations across plausible values. Recovery under the simulated model shows whether the pipeline can recover that model; it does not establish that the real history followed it.
5. Compare a small predeclared set of alternatives and report their scores, assumptions, and uncertainty. Do not present only the winning topology or point estimate.

## Minimum report

Report the data build, callable regions, sample and population counts, sample dates, phasing and map source, SNP ascertainment, SFS projection or genealogy settings, model diagram/file, free and fixed parameters with bounds and units, mutation rate, generation interval, software versions and license conditions, all optimizer starts/seeds, convergence diagnostics, uncertainty method, fit statistic and alternatives, and sensitivity analyses. Include failed fits and note parameters that are weakly identified. Preserve the generated SFS or model input, logs, and checksums needed to reproduce each result.

## Source and execution boundary

This guide combines published method principles with the pinned, licensed Demes specification; it includes no inference engine, source code, model template, or population data. fastsimcoal2's official v2.8 manual is available, but a redistributable software license was not verified. Relate's official documentation identifies an academic-use license; its linked license file returned 404 during this review, so no software source or command wrapper is included. Exact source records and citations are in `references/SOURCES.md`.
