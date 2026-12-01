# Sources and scope

Original EvoPilot methods guidance and helper; no external source code, tutorial text or data was copied. Reviewed official interfaces on 2026-12-02:

- NumPy [`Generator.choice`](https://numpy.org/doc/stable/reference/random/generated/numpy.random.Generator.choice.html): sampling with replacement used by the helper. Local smoke uses the installed NumPy version, recorded in its output; no dependency upgrade is implied by the moving documentation URL.
- SciPy [`permutation_test`](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.permutation_test.html): distinctions between independent labels, paired swaps and pairings. SciPy is optional and is not invoked by the helper.
- scikit-learn [Gaussian mixture models](https://scikit-learn.org/stable/modules/mixture.html): GaussianMixture and BayesianGaussianMixture model interfaces, covariance choices and model comparison. No scikit-learn fit has been executed for this addition; beta-mixture fitting is not implemented.

The bootstrap is a narrow statistical primitive, not an upstream pipeline port. Its synthetic smoke checks numerical/recording behavior only and does not validate a biological design, a genomic block scheme or a population conclusion.
