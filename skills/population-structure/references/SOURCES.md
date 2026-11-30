# Attribution and adaptation

Source: Manuel Corpas / ClawBio, `skills/claw-ancestry-pca/SKILL.md`.
Commit: `718bcf9b0471c1b255f63974fb62175bd70c88cb`.
URL: https://github.com/ClawBio/ClawBio/blob/718bcf9b0471c1b255f63974fb62175bd70c88cb/skills/claw-ancestry-pca/SKILL.md
License: MIT; copied in LICENSE beside this file.

Changes: condensed to method guidance, removed bundled SGDP and precomputed-demo assumptions, fixed-cohort labels and hardcoded CLI entrypoint; added explicit build/parameter confirmation, data-dependent interpretation and local Job/Artifact usage. No upstream scripts or datasets are bundled. Dependencies: installed version of PLINK/bcftools for real methods; NumPy/matplotlib only for the synthetic smoke analysis.

BioMate-KB `skills/general/pcamethods/SKILL.md` at `c9bd4d8eb6edc5308a8f55e6184dce9e8afadf12` and its CC-BY-4.0 content license were inspected. Not imported: its microarray/imputation workflow and Bioconductor R requirements are not needed by the initial genotype PCA chain; the unusual retry advice needs independent method review.
