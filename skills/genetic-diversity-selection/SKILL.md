---
name: genetic-diversity-selection
description: Calculate nucleotide diversity, Watterson's theta, Tajima's D, and population differentiation with scikit-allel; assess selection scans only with appropriate phased data and nulls.
license: MIT
---

# Genetic diversity and selection statistics

Adapted from GPTomics/bioSkills `population-genetics/scikit-allel-analysis/SKILL.md` at the reviewed `d91ed3d` snapshot. The upstream file supplies the scikit-allel data model, diversity/windowing examples, SFS and selection-analysis entry points; attribution and changes are in `references/SOURCES.md`. `scripts/windowed_diversity.py` is a local executable adaptation of those library calls, not copied upstream code.

## Data contract

- Confirm reference build, contig names and lengths, genotype ploidy, sample grouping, variant representation, call rate, and ascertainment. Use the same callable-base definition when comparing samples or populations.
- VCF positions are 1-based. The supplied FASTA `.fai` provides contig lengths; the optional BED mask is 0-based half-open.
- `GenotypeArray` represents unphased genotype calls; `HaplotypeArray` represents phased alleles. Missing allele calls remain missing in scikit-allel's count arrays; do not convert missing to reference.
- The helper loads the VCF into memory. For VCFs larger than available RAM, convert to Zarr and process contig or chunk slices instead of running it unchanged.

## Per-population summaries

```python
import allel

callset = allel.read_vcf("cohort.vcf.gz", fields=["variants/CHROM", "variants/POS", "calldata/GT"])
gt = allel.GenotypeArray(callset["calldata/GT"])
ac = gt.count_alleles()

# Supply the region bounds so invariant bases contribute to the denominator.
pi = allel.sequence_diversity(callset["variants/POS"], ac, start=1, stop=contig_length)
theta_w = allel.watterson_theta(callset["variants/POS"], ac, start=1, stop=contig_length)
tajima_d = allel.tajima_d(ac, pos=callset["variants/POS"], start=1, stop=contig_length)
```

`pi` and theta are per-base estimates only relative to the chosen region or accessibility mask. Passing only observed variant positions lets software infer the span from first to last variant, which biases the denominator. Tajima's D summarizes the frequency spectrum and needs adequate segregating sites; it is not an estimate of selection by itself.

## Windowed scan

Requires Python with NumPy and scikit-allel (`python -m pip install numpy scikit-allel`).

```sh
python skills/genetic-diversity-selection/scripts/windowed_diversity.py \
  cohort.vcf.gz reference.fa.fai windows.tsv \
  --window 100000 --step 50000 --accessible-bed callable.bed
```

The script emits per-contig windows with pi, Watterson's theta, Tajima's D, callable-base count, and variant count. If no callable BED is supplied, the full reference span is used; do not compare such estimates across cohorts with different callability. The output is descriptive and does not establish a selective sweep.

## Between-population statistics

For two populations with matched variants, use an estimator whose sampling behavior fits the study design. Under sample-size asymmetry, Hudson's estimator is a useful starting point:

```python
num, den = allel.hudson_fst(ac_pop1, ac_pop2)
fst = num.sum() / den.sum()
```

Keep negative per-site numerator contributions and aggregate as a ratio of sums. Never take `mean(num / den)`; sites with tiny denominators then dominate. Distinguish SNP ascertainment, missingness, and sample size from biological differentiation.

## Selection scans: requirements before interpretation

| Statistic | Data and contrast | Main limitation |
|---|---|---|
| Tajima's D | Within-population SFS | Demography, structure, linked selection, and sample design also change the SFS. |
| iHS / nSL | Phased within-population haplotypes | Requires reliable phasing and allele-frequency standardization; use matched nulls and report the exact normalization. |
| XP-EHH | Phased haplotypes in two specified populations | Population choice and phasing quality define the contrast; a tail is a candidate region, not a causal adaptation. |
| H12 / H2/H1 | Haplotype frequencies | Sensitive to recombination, sample size, and demographic history; compare to simulations or a stated empirical null. |

For any scan, define the tested genome, callable regions, recombination map, frequency bins, missingness rules, window or variant-level aggregation, multiple-testing procedure, and null model before selecting candidates. Replicate with independent methods and functional evidence; do not call a single top window a validated sweep.

The upstream scikit-allel skill does not make population demography, functional interpretation, or local ancestry interchangeable. No selection result or introgression claim is produced by this skill without real study data and a suitable null model.
