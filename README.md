# PMET — Paired Motif Enrichment Tool

[中文说明](README.zh.md)

Which pairs of transcription factor motifs occur together in the promoters (or any other sequences) of a gene set more often than expected? PMET answers that with a command line pipeline and a web application. Enrichment of a motif pair is a lead to follow up; it does not show that the factors bind or cooperate.

## Quick start

```bash
make build
bash scripts/workflows/pair.sh -d data/demos/promoters/pairing/demo -g data/demos/promoters/pairing/demo/gene.txt -o results/cli/demo
head results/cli/demo/motif_output.txt
```

Needs Rust 1.88 or newer (`cargo` on `PATH`), Python 3 with `apps/pmet_backend/requirements.lock`, the MEME suite (`fasta-get-markov`), `bedtools` and `samtools`.

## Workflows

| Script | Use it for |
| --- | --- |
| `scripts/workflows/promoter.sh` | promoters, from a genome and GFF3 |
| `scripts/workflows/intervals.sh` | ATAC / ChIP peaks or any FASTA |
| `scripts/workflows/elements.sh` | mRNA, exon, CDS or UTR sequences |
| `scripts/workflows/pair.sh` | a new gene list against an existing index |
| `scripts/workflows/sweep.sh` | parameter sweeps |

```bash
bash scripts/fetch_data.sh --reference                      # TAIR10, about 220 MB
bash scripts/workflows/promoter.sh -g my_clusters.txt       # defaults to TAIR10 and Franco-Zorrilla motifs
bash scripts/workflows/intervals.sh -s peaks.fa -m motifs.meme -g clusters.txt
```

A gene list is `cluster<TAB>gene` per line; a plain list of genes is one cluster. Every script documents its options with `-h`; a letter means the same everywhere (`-s` sequence, `-a` annotation, `-m` motifs, `-g` genes, `-c` information content threshold, `-t` threads).

## Results

`motif_output.txt` has one row per cluster and motif pair, ordered by significance within a cluster:

| Column | Meaning |
| --- | --- |
| Cluster, Motif 1, Motif 2 | the test |
| Number of genes in cluster with both motifs | observed |
| Total number of genes with both motifs | in the indexed background |
| Number of genes in cluster | cluster size |
| Raw p-value | hypergeometric |
| Adjusted p-value (BH), (Bonf), (Global Bonf) | corrected within the cluster, or over all clusters |
| Genes | cluster genes carrying both motifs |

Next to it are heatmaps and `run.json`: parameters, input checksums, counts, run time and version. Details: [docs/workflows.md](docs/workflows.md) and [docs/methods/pmet.md](docs/methods/pmet.md).

## Web application

```bash
make fetch-data     # reference and pre-computed indexes, about 16 GB
make admin-token    # optional: enables /admin
make up             # http://localhost:5960
```

On a server, `make deploy` runs the images built by CI instead of compiling them. Operator files live in `deploy/configure/`. See [docs/deployment.md](docs/deployment.md) and [docs/email-setup.md](docs/email-setup.md).

## Layout

```text
core/      Rust indexing and pairing engines (see core/README.md)
scripts/   workflows/ pipelines; indexing/ and plotting/ Python; dev/ tools
apps/      pmet_backend (FastAPI + Celery), pmet_frontend (Next.js)
deploy/    docker compose, nginx, operator configuration
data/      demo inputs, gene lists, motif libraries; downloads land here
tests/     backend, pipeline, deploy, end-to-end
docs/      documentation
results/   outputs: app/ (web), cli/ (command line), tests/
```

## Development

```bash
make test            # engines, unit tests, demo workflows
make test-e2e-full   # adds TAIR10 promoter and element runs
make help            # everything else
```

Tests are described in [tests/README.md](tests/README.md), the backend–frontend contract in [docs/api-contract.md](docs/api-contract.md), and all pages in [docs/README.md](docs/README.md).
