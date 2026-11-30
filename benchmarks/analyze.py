"""Small synthetic-fixture smoke analysis, not a general VCF analysis pipeline.

LD pruning is greedy across this tiny single-contig fixture (r² <= .8).
Expected heterozygosity 2p(1-p) is per segregating fixture locus, NOT genome-wide pi.
PCA uses centered, allele-frequency standardized diploid dosage and NumPy SVD.
"""
import json
import sys
from pathlib import Path
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

source, destination = map(Path, sys.argv[1:])
destination.mkdir(parents=True, exist_ok=True)
rows = []
samples = None
for line in source.read_text().splitlines():
    if line.startswith("#CHROM\t"):
        samples = line.split("\t")[9:]
    elif not line.startswith("#"):
        fields = line.split("\t")
        if len(fields[3]) != 1 or len(fields[4]) != 1:
            raise ValueError("This smoke example requires biallelic SNPs")
        genotypes = [value.split(":")[0].replace("|", "/").split("/") for value in fields[9:]]
        if any(len(gt) != 2 or any(allele not in ("0", "1") for allele in gt) for gt in genotypes):
            raise ValueError("This smoke example requires complete diploid 0/1 genotypes")
        rows.append([sum(map(int, gt)) for gt in genotypes])
if samples is None or not rows:
    raise ValueError("No VCF sample header or genotypes")
dosage = np.array(rows, dtype=float).T
p = dosage.mean(axis=0) / 2
variable = (p > 0) & (p < 1)
scaled = (dosage[:, variable] - 2 * p[variable]) / np.sqrt(2 * p[variable] * (1 - p[variable]))
keep = []
for column in range(scaled.shape[1]):
    if all(np.corrcoef(scaled[:, column], scaled[:, prior])[0, 1] ** 2 <= .8 for prior in keep):
        keep.append(column)
u, singular, _ = np.linalg.svd(scaled[:, keep], full_matrices=False)
coordinates = u[:, :2] * singular[:2]
if coordinates.shape[1] != 2:
    raise ValueError("At least two independent variants needed for PCA")
with (destination / "pca.tsv").open("w") as output:
    output.write("sample\tPC1\tPC2\n")
    for sample, point in zip(samples, coordinates):
        output.write(f"{sample}\t{point[0]:.8f}\t{point[1]:.8f}\n")
fig, ax = plt.subplots(figsize=(6, 4))
for sample, point in zip(samples, coordinates):
    ax.scatter(*point, color="#148579" if sample.startswith("A") else "#b57730")
    ax.annotate(sample, point, xytext=(4, 4), textcoords="offset points")
ax.set(xlabel="PC1", ylabel="PC2", title="Synthetic fixture · LD-pruned PCA")
fig.tight_layout()
fig.savefig(destination / "pca.svg")
summary = {
    "data_origin": "synthetic_fixture",
    "sample_count": len(samples), "variant_count": dosage.shape[1],
    "ld_pruned_variants": len(keep), "ld_r2_threshold": .8,
    "mean_expected_heterozygosity": float(np.mean(2 * p * (1 - p))),
    "observed_heterozygosity": float(np.mean(dosage == 1)),
    "interpretation": "Per-locus fixture statistics; no genome-wide diversity or population inference claim.",
    "numpy_version": np.__version__, "scientific_conclusion": "not_assessed"
}
(destination / "summary.json").write_text(json.dumps(summary, indent=2))
print(json.dumps(summary))
