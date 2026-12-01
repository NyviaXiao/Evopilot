# Source and adaptation record

Reviewed 2026-12-01. This is a narrow adaptation; no upstream script or dataset is bundled.

| Source | Pin and license | Use here |
|---|---|---|
| GPTomics/bioSkills, `population-genetics/plink-basics/SKILL.md` | Commit `d91ed3d` (reviewed source snapshot); repository MIT, copy at `LICENSE` | Adapted the PLINK 1.9/2 version distinction, VCF-to-PGEN framing, allele bookkeeping, QC ordering, and warnings against universal thresholds. Rewritten into EvoPilot's staged command workflow. |
| ClawBio, `skills/claw-ancestry-pca/SKILL.md` | Commit `718bcf9b0471c1b255f63974fb62175bd70c88cb`; MIT, see `../../population-structure/references/` | Separate existing skill; its PCA interpretation and reference-panel caveats are linked rather than copied into this skill. |

No source code from bioSkills was copied. The PLINK commands above are EvoPilot-authored examples and must be checked against the installed PLINK 2 version and study design.
