#!/usr/bin/env python3
"""Run the pinned Loter two-source smoothing workflow on prepared haplotypes."""

import argparse
import json
from importlib.metadata import version
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("reference_1", type=Path, help="First phased reference matrix, shape haplotypes x SNPs")
parser.add_argument("reference_2", type=Path, help="Second phased reference matrix, same SNP order")
parser.add_argument("admixed", type=Path, help="Phased target matrix, shape haplotypes x SNPs")
parser.add_argument("output", type=Path, help="Output ancestry-index .npy path")
parser.add_argument("--threads", type=int, default=1, help="Loter worker threads (default: 1)")
args = parser.parse_args()

import numpy as np

if args.threads < 1:
    parser.error("--threads must be a positive integer")

references = [np.load(args.reference_1, allow_pickle=False), np.load(args.reference_2, allow_pickle=False)]
admixed = np.load(args.admixed, allow_pickle=False)
for path, matrix in zip((args.reference_1, args.reference_2), references):
    if matrix.ndim != 2 or matrix.shape[0] == 0:
        parser.error(f"reference matrix must be a non-empty 2D array: {path}")
    if not np.isin(matrix, (0, 1)).all():
        parser.error(f"reference matrix must contain only complete 0/1 alleles: {path}")
if admixed.ndim != 2 or admixed.shape[0] == 0 or admixed.shape[0] % 2:
    parser.error("admixed matrix must contain a positive even number of haplotypes for diploid phase correction")
if not np.isin(admixed, (0, 1)).all():
    parser.error("admixed matrix must contain only complete 0/1 alleles")
if references[0].shape[1] != references[1].shape[1] or references[0].shape[1] != admixed.shape[1]:
    parser.error("all matrices must have the same number of SNP columns; verify their ordered variant sets separately")

import loter.locanc.local_ancestry as lc

range_lambda = np.arange(1.5, 5.5, 0.5)
result = lc.loter_smooth(
    l_H=references,
    h_adm=admixed,
    range_lambda=range_lambda,
    threshold=0.90,
    rate_vote=0.5,
    nb_bagging=20,
    num_threads=args.threads,
)
result = np.asarray(result)
if result.shape != admixed.shape:
    raise ValueError(f"Loter returned shape {result.shape}, expected {admixed.shape}")

args.output.parent.mkdir(parents=True, exist_ok=True)
np.save(args.output, result, allow_pickle=False)
args.output.with_suffix(args.output.suffix + ".json").write_text(
    json.dumps(
        {
            "method": "loter_smooth",
            "references_in_index_order": [str(args.reference_1), str(args.reference_2)],
            "admixed": str(args.admixed),
            "output": str(args.output),
            "shape_haplotypes_by_snps": list(result.shape),
            "range_lambda": range_lambda.tolist(),
            "threshold": 0.90,
            "rate_vote": 0.5,
            "nb_bagging": 20,
            "num_threads": args.threads,
            "software": {"numpy": np.__version__, "loter": version("loter")},
        },
        indent=2,
    )
    + "\n",
    encoding="utf-8",
)
