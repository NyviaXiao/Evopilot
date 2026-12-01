#!/usr/bin/env python3
"""Percentile bootstrap for an equally weighted mean of independent block estimates."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('input', type=Path, help='TSV with unique block_id and finite estimate columns')
parser.add_argument('output', type=Path)
parser.add_argument('--resamples', type=int, default=2000)
parser.add_argument('--confidence', type=float, default=0.95)
parser.add_argument('--seed', type=int, required=True)
args = parser.parse_args()
if args.resamples < 2 or not 0 < args.confidence < 1 or args.seed < 0:
    parser.error('resamples must be >= 2, confidence in (0,1), and seed nonnegative')

with args.input.open(encoding='utf-8', newline='') as handle:
    reader = csv.DictReader(handle, delimiter='\t')
    if not reader.fieldnames or not {'block_id', 'estimate'}.issubset(reader.fieldnames):
        parser.error('input requires block_id and estimate columns')
    records = list(reader)
ids = [row['block_id'] for row in records]
if len(ids) < 2 or any(not name.strip() for name in ids) or len(set(ids)) != len(ids):
    parser.error('input requires at least two distinct, non-empty block IDs')
values = np.asarray([float(row['estimate']) for row in records], dtype=float)
if not np.isfinite(values).all():
    parser.error('all estimates must be finite; handle missingness before this analysis')

rng = np.random.default_rng(args.seed)
means = np.empty(args.resamples)
for iteration in range(args.resamples):
    means[iteration] = rng.choice(values, size=len(values), replace=True).mean()
alpha = (1 - args.confidence) / 2
with args.input.open('rb') as handle:
    digest = hashlib.file_digest(handle, 'sha256').hexdigest()
report = {
    'estimand': 'equally_weighted_mean_of_independent_block_estimates',
    'input': str(args.input), 'input_sha256': digest,
    'blocks': len(values), 'estimate': float(values.mean()),
    'confidence': args.confidence,
    'percentile_interval': np.quantile(means, [alpha, 1 - alpha], method='linear').tolist(),
    'resamples': args.resamples, 'seed': args.seed,
    'software': {'numpy': np.__version__},
    'assumption': 'rows are appropriate independent resampling units; independence not assessed',
    'scientific_conclusion': 'requires_review',
}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
