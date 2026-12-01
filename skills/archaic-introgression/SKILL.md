---
name: archaic-introgression
description: Screen genomes for candidate archaic introgression with SPrime and combine segment, allele-sharing, local-ancestry, and model evidence without overclaiming.
license: Apache-2.0
---

# Archaic introgression screening

This guide adapts the SPrime method and command documentation reviewed at commit `5ff0e15c8bb1993c94a0d28dd166251b1be31bbe` (program version `20May22.855`). Source and license details are in `references/SOURCES.md`. The helper invokes an installed SPrime jar; no upstream source code, jar, or reference panel is bundled.

## Use more than one evidence class

| Evidence | What it tests | What it cannot establish alone |
|---|---|---|
| SPrime candidate segments | Whether a region is unusually compatible with introgression under the method's outgroup and genetic-map assumptions | The donor's exact identity, a unique event date, or a causal phenotype |
| f/D statistics with block jackknife | Genome-wide or locus-aware allele-sharing asymmetry under a quartet | Direction or date without a specified demographic model; ancient structure can also generate asymmetry |
| Local ancestry or tract methods | Ancestry assignment along phased chromosomes against explicit references | Reliable short/old tracts when phasing and reference panels are weak |
| Alternative demographic models and simulations | Whether the candidate signal is distinctive under stated alternatives | A model-independent proof; conclusions remain conditional on simulated assumptions |

Use candidate calls as a screen. Check the same region against variant quality, callability, recombination-map coverage, sample relatedness, population structure, reference choice, and an independent evidence class. Preserve the full set of tested samples and parameters so that score thresholds are not chosen after inspecting a preferred locus.

## SPrime input contract

The upstream README requires a VCF containing all autosomes, genotype (`GT`) calls, and no missing alleles; an outgroup file with one sample ID per line; and a PLINK-format genetic map in centimorgans whose chromosome names match the VCF. Supply all autosomes even when `chrom=` requests a single chromosome, because genome-wide density cannot be estimated from one chromosome. Keep genome build, sample IDs, map units, and chromosome naming consistent.

The main options are `gt=`, `outgroup=`, `map=`, and `out=`. Optional method settings include `chrom=`, `maxfreq=` (default `0.01`), `minscore=` (default `100000`), and `mu=` (default `1.2e-8`); use the pinned upstream README and paper to decide whether a non-default setting is scientifically justified. These are method controls, not universal significance cutoffs. SPrime writes output files using the supplied prefix, including a log and score output; archive all outputs and the exact command.

The wrapper runs on Bash with Java 8 or newer and an SPrime jar supplied by the user:

```sh
bash skills/archaic-introgression/scripts/run_sprime.sh \
  /opt/sprime/sprime.jar cohort.autosomes.vcf.gz outgroup.samples map.txt results/neanderthal 16 \
  maxfreq=0.01 minscore=100000
```

Arguments after heap size are passed through as SPrime `key=value` options. The helper checks only the invocation boundary; it cannot certify VCF completeness, sample identity, map correctness, Java compatibility, or result validity.

## Interpretation and reporting

Report the SPrime version, full command, Java version, input checksums, reference assembly, outgroup IDs, map source and units, chromosome set, excluded samples/regions, score filters, and all emitted files. Cite the method: Browning et al. (2018), *Cell* 173:53–61, DOI [10.1016/j.cell.2018.02.031](https://doi.org/10.1016/j.cell.2018.02.031). Do not convert candidate segment count or SPrime score into a genome-wide admixture proportion without a separately justified model.

`admixfrog` was reviewed as a candidate ancient-DNA tool, but its inspected package metadata did not identify a precise BSD license subtype and no LICENSE file was available at the reviewed source. It is not included or represented as a migrated dependency; see `skills/SOURCES.md`.
