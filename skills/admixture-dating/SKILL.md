---
name: admixture-dating
description: Choose and interpret genetic methods for dating admixture in ancient or present-day samples, including DATES ancestry-covariance decay.
---

# Dating admixture

This method guide is adapted from the DATES methods account in Chintalapati, Patterson, and Moorjani (2022), published under a Creative Commons Attribution license. The DATES implementation itself is not copied or bundled: the inspected software repository did not provide a verifiable license. See `references/SOURCES.md` for the exact paper and software review records.

## Pick a method for the available data

| Data situation | Method class to consider | Main constraint |
|---|---|---|
| One low-coverage ancient diploid genome with two plausible source proxies | DATES-style single-sample ancestry covariance | Depends on allele-frequency contrasts and two-source model; sparse ancient calls still need sensitivity analysis |
| Many individuals in a present-day admixed population | ALDER/ROLLOFF-like admixture-LD decay | Needs population-level samples; closely related sources and continuous gene flow complicate the curve |
| High-quality phased target and references with detectable ancestry tracts | Tract-length or chromosome-painting methods | Requires reliable phasing and local ancestry; old admixture leaves short tracts |
| Multiple pulses or extended admixture | Compare explicit multi-component or continuous-gene-flow models | A single exponential can return an average between event times |

DATES estimates weighted ancestry covariance across marker pairs binned by genetic distance. Its workflow estimates genome-wide ancestry proportions from two reference populations, evaluates shared ancestry at paired markers, then fits the decay of weighted covariance as genetic distance increases. The pulse model expects exponential decay; the inferred date is conditional on that model, chosen references, marker ascertainment, and recombination map.

## Analysis gates

1. Define the target, two source proxies, outgroups, sample dates, and the historical claim before fitting. A proxy population is not automatically the literal source.
2. Harmonize genome build, allele coding, SNP set, genetic map, and sample labels. For ancient DNA, report coverage, pseudo-haploid calling, damage and contamination controls, missingness, and ascertainment. Do not silently treat missing genotypes as reference alleles.
3. Fit the method's supported model to each sample or population separately as intended by the software. Record whether the target is a single individual or a pooled set; the likelihood construction differs by target design.
4. Examine the weighted covariance against genetic distance and the fitted residuals. Report the usable distance interval, map units, number of informative marker pairs, and uncertainty procedure. A weak or non-decaying curve is not a date.
5. For plausible multiple pulses, fit a pre-specified single-pulse and multi-pulse alternative and compare the actual model-fit criterion. Avoid adding exponentials only because they improve a post-hoc fit.
6. Report generations as the software estimates them. Convert to calendar years only with an explicit generation interval and, for an ancient individual, an explicit sample-age convention. Propagate uncertainty from both inputs.
7. Cross-check the source model with f/D tests, alternative references, and demographic simulations. Agreement among methods is evidence conditional on their shared assumptions, not an independent proof if they share the same data or source panel.

The DATES paper's simulations show why sample quality and source choice matter: missing calls and alternative references can move the fitted date, and multiple pulses can be summarized by an intermediate single-pulse estimate. The published methods article is a method source, not a guarantee that any one dataset has enough information to date admixture.

## Software boundary

The command syntax and parameter-file options for DATES vary across versions. Read the documentation shipped with the exact binary or source revision before running it, save that revision and full command, and do not reuse an old parameter file without checking its meaning. This repository does not include DATES code, binaries, or a runner because the inspected `priyamoorjani/DATES` repository revision did not expose a LICENSE file. The method evidence and citation do not imply permission to redistribute the software.

Primary method reference: Chintalapati M, Patterson N, Moorjani P (2022), “The spatiotemporal patterns of major human admixture events during the European Holocene,” *eLife* 11:e77625, DOI [10.7554/eLife.77625](https://doi.org/10.7554/eLife.77625). For the original ancient-genome single-sample ancestry-covariance method, see Moorjani et al. (2016), *PNAS* 113:14678–14683, DOI [10.1073/pnas.1514696113](https://doi.org/10.1073/pnas.1514696113).
