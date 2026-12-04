# PMET documentation

| Page | What it answers |
| --- | --- |
| [commands.md](commands.md) | all `./pmet` commands and options, input files, results |
| [workflows.md](workflows.md) | which pipeline to run and what it writes |
| [methods/pmet.md](methods/pmet.md) | what PMET computes and why |
| [methods/promoter-extraction.md](methods/promoter-extraction.md) | how promoters are derived from a GFF3 |
| [methods/homotypic-contract.md](methods/homotypic-contract.md) | the on-disk format of an index |
| [methods/indexing-spec.md](methods/indexing-spec.md) | exact behaviour of the indexing engines |
| [methods/pairing-spec.md](methods/pairing-spec.md) | exact behaviour of the pairing engines |
| [methods/overlap-ic-strand.md](methods/overlap-ic-strand.md) | how overlapping motif hits are handled on both strands |
| [api-contract.md](api-contract.md) | the interface between web frontend and backend |
| [deployment.md](deployment.md) | running the web stack |
| [email-setup.md](email-setup.md) | result e-mails |
| [reference/removed-options.md](reference/removed-options.md) | the MinHash prefilter and Poisson scoring: what they did and why they are gone |
| [reference/runtime-reference.md](reference/runtime-reference.md) | expected run times |
| [reference/engine-report.md](reference/engine-report.md) | engine review, fixes, rewrites and benchmarks |
| [glossary.md](glossary.md) | terms |
| [TODO.md](TODO.md) | open work |

`legal/` holds vendor agreements, `figures/` the diagrams. Tests are described in [../tests/README.md](../tests/README.md).

## Repository

```text
pmet       command line entry point
core/      Rust engines
scripts/   the workflows behind ./pmet
apps/      web backend and frontend
deploy/    Docker configuration
data/      examples, gene lists, motif libraries, downloads
tests/     see tests/README.md
docs/      method and reference pages, listed in docs/README.md
results/   everything PMET writes
```
