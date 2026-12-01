#!/usr/bin/env python3
"""Windowed diversity summaries from a VCF using scikit-allel."""

import argparse
import csv
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("vcf", type=Path)
parser.add_argument("fai", type=Path, help="FASTA index with contig lengths")
parser.add_argument("output", type=Path)
parser.add_argument("--window", type=int, default=100_000)
parser.add_argument("--step", type=int, default=50_000)
parser.add_argument("--accessible-bed", type=Path, help="0-based, half-open callable intervals")
args = parser.parse_args()
if args.window <= 0 or args.step <= 0:
    parser.error("--window and --step must be positive")

import allel
import numpy as np

lengths = {}
with args.fai.open(encoding="utf-8") as handle:
    for line in handle:
        fields = line.rstrip("\n").split("\t")
        lengths[fields[0]] = int(fields[1])

callable_intervals = {contig: [] for contig in lengths}
if args.accessible_bed:
    with args.accessible_bed.open(encoding="utf-8") as handle:
        for line in handle:
            if line.startswith("#") or not line.strip():
                continue
            contig, start, stop, *_ = line.rstrip("\n").split("\t")
            start0, stop0 = int(start), int(stop)
            if contig not in lengths or start0 < 0 or stop0 <= start0 or stop0 > lengths[contig]:
                raise ValueError(f"Invalid callable BED interval: {line.rstrip()}")
            callable_intervals[contig].append((start0, stop0))

callset = allel.read_vcf(str(args.vcf), fields=["variants/CHROM", "variants/POS", "calldata/GT"])
chrom = callset["variants/CHROM"]
pos = callset["variants/POS"]
gt = allel.GenotypeArray(callset["calldata/GT"])

with args.output.open("w", newline="", encoding="utf-8") as handle:
    writer = csv.writer(handle, delimiter="\t")
    writer.writerow(["contig", "start", "stop", "callable_bases", "variant_count", "pi", "theta_w", "tajima_d"])

    for contig, length in lengths.items():
        selected = chrom == contig
        if not selected.any():
            continue

        contig_pos = pos[selected]
        ac = gt[selected].count_alleles()
        accessible = None
        if args.accessible_bed:
            accessible = np.zeros(length, dtype=bool)
            for start0, stop0 in callable_intervals[contig]:
                accessible[start0:stop0] = True

        pi, windows, n_bases, counts = allel.windowed_diversity(
            contig_pos, ac, size=args.window, start=1, stop=length,
            step=args.step, is_accessible=accessible,
        )
        theta, _, _, _ = allel.windowed_watterson_theta(
            contig_pos, ac, size=args.window, start=1, stop=length,
            step=args.step, is_accessible=accessible,
        )
        tajima_d, _, _ = allel.windowed_tajima_d(
            contig_pos, ac, size=args.window, start=1, stop=length,
            step=args.step,
        )

        for window, callable_bases, variant_count, pi_value, theta_value, d_value in zip(
            windows, n_bases, counts, pi, theta, tajima_d, strict=True,
        ):
            writer.writerow([
                contig, int(window[0]), int(window[1]), int(callable_bases),
                int(variant_count), pi_value, theta_value, d_value,
            ])
