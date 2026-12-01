#!/usr/bin/env python3
"""Write one reproducible synthetic pulse-admixture replicate with msprime."""

import argparse
import json
from importlib.metadata import version
from pathlib import Path


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--out-prefix", type=Path, required=True)
parser.add_argument("--seed", type=int, default=41)
parser.add_argument("--admixed-samples", type=int, default=20, help="Number of diploid target individuals")
parser.add_argument("--sequence-length", type=float, default=1_000_000)
parser.add_argument("--recombination-rate", type=float, default=1e-8)
parser.add_argument("--mutation-rate", type=float, default=1.2e-8)
parser.add_argument("--admix-time", type=float, default=100, help="Generations ago")
parser.add_argument("--split-time", type=float, default=1000, help="Source split from common ancestor, generations ago")
parser.add_argument("--north-proportion", type=float, default=0.7)
args = parser.parse_args()

if not 1 <= args.seed <= 2**32 - 2:
    parser.error("seed must be in [1, 2**32 - 2] so both msprime random seeds are valid")
if args.admixed_samples < 1 or args.sequence_length <= 0 or args.recombination_rate < 0 or args.mutation_rate < 0:
    parser.error("sample count and sequence length must be positive; rates must be non-negative")
if not 0 < args.admix_time < args.split_time:
    parser.error("pulse time must be positive and more recent than the source split time")
if not 0 < args.north_proportion < 1:
    parser.error("north proportion must be strictly between 0 and 1")

import msprime

demography = msprime.Demography()
for name in ("ANCESTRAL", "NORTH", "SOUTH", "ADMIXED"):
    demography.add_population(name=name, initial_size=10_000)
demography.add_admixture(
    time=args.admix_time,
    derived="ADMIXED",
    ancestral=["NORTH", "SOUTH"],
    proportions=[args.north_proportion, 1 - args.north_proportion],
)
demography.add_population_split(time=args.split_time, derived=["NORTH", "SOUTH"], ancestral="ANCESTRAL")
demography.sort_events()

ancestry = msprime.sim_ancestry(
    samples={"ADMIXED": args.admixed_samples},
    demography=demography,
    sequence_length=args.sequence_length,
    recombination_rate=args.recombination_rate,
    random_seed=args.seed,
)
mutated = msprime.sim_mutations(ancestry, rate=args.mutation_rate, random_seed=args.seed + 1)

args.out_prefix.parent.mkdir(parents=True, exist_ok=True)
trees_path = Path(str(args.out_prefix) + ".trees")
vcf_path = Path(str(args.out_prefix) + ".vcf")
manifest_path = Path(str(args.out_prefix) + ".json")
mutated.dump(trees_path)
with vcf_path.open("w", encoding="utf-8") as vcf:
    mutated.write_vcf(vcf)
manifest_path.write_text(
    json.dumps(
        {
            "synthetic": True,
            "model": "single pulse into ADMIXED from NORTH and SOUTH; NORTH and SOUTH split from ANCESTRAL",
            "samples_diploid": args.admixed_samples,
            "sequence_length": args.sequence_length,
            "recombination_rate": args.recombination_rate,
            "mutation_rate": args.mutation_rate,
            "admix_time_generations_ago": args.admix_time,
            "source_split_generations_ago": args.split_time,
            "north_proportion": args.north_proportion,
            "south_proportion": 1 - args.north_proportion,
            "ancestry_seed": args.seed,
            "mutation_seed": args.seed + 1,
            "software": {"msprime": version("msprime")},
            "tree_count": mutated.num_trees,
            "site_count": mutated.num_sites,
            "mutation_count": mutated.num_mutations,
        },
        indent=2,
    )
    + "\n",
    encoding="utf-8",
)
