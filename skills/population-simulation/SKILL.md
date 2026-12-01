---
name: population-simulation
description: Build reproducible coalescent and admixture simulations with msprime for demographic model checks and method sensitivity analysis.
---

# Population simulation with msprime

Use simulation to make a model's assumptions explicit, explore identifiability, and calibrate a statistic under stated alternatives. A simulation reproduces the model you specified; it does not establish that the model describes the sampled history. The API pin and dependency boundary are in `references/SOURCES.md`.

The bundled helper is a locally authored pulse-admixture example using the msprime 1.4.4 API. It builds two source populations that split from a common ancestor, then a diploid admixed target receiving a single pulse from those sources. The model is backward-time: `add_admixture(time=...)` moves lineages from the derived target to its ancestral sources at the specified generations before present.

## Run a reproducible synthetic replicate

Install `msprime==1.4.4` in a dedicated environment. The upstream msprime repository is GPL-3.0; this helper calls its public API and does not contain copied upstream code. Run:

```sh
python skills/population-simulation/scripts/pulse_admixture.py \
  --out-prefix scratch/pulse --seed 41 --admixed-samples 20 \
  --sequence-length 1000000 --admix-time 100 --split-time 1000 \
  --north-proportion 0.7
```

The other source proportion is `1 - north-proportion`. The helper writes `.trees`, `.vcf`, and `.json` files. The JSON records the model settings and library versions; the tree sequence also contains msprime provenance. The VCF is only a small synthetic example and is not reference data.

## Extend the model deliberately

- Change one modeling assumption per sensitivity run: source split time, pulse time/proportions, effective sizes, recombination map/rate, mutation model/rate, sample size, or missingness/ascertainment applied downstream.
- For continuous gene flow, structure, bottlenecks, or multiple pulses, add the corresponding explicit demographic events and validate event order with `demography.debug()`. Do not approximate every historical process as one pulse.
- For an inference benchmark, simulate many independent replicates across the parameter range and analyze each with the same pipeline, filters, map, and summary statistics used for real data. Record failures and null/alternative models as well as successful fits.
- Report the seed, software versions, demography, mutation/recombination assumptions, sequence length, ploidy, sample design, and downstream ascertainment. Do not infer biological effect sizes from this toy script.

The helper intentionally generates only one simple model; changing it into a validated benchmark requires a separately specified model grid and replicate plan.
