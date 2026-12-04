# PMET — Paired Motif Enrichment Tool

**[English](#en) · [中文](#cn)**

<a id="en"></a>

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

---

<a id="cn"></a>

# PMET — 成对 motif 富集工具

在一组基因的启动子（或其它序列）里，哪些转录因子 motif 成对出现的频率高于预期？PMET 提供命令行流程和网页应用来回答这个问题。motif 对富集是值得跟进的线索，本身不能证明对应转录因子结合或协同。

## 快速开始

```bash
make build
bash scripts/workflows/pair.sh -d data/demos/promoters/pairing/demo -g data/demos/promoters/pairing/demo/gene.txt -o results/cli/demo
head results/cli/demo/motif_output.txt
```

需要 Rust 1.88 或更新版本（`cargo` 在 `PATH` 中）、装好 `apps/pmet_backend/requirements.lock` 的 Python 3、MEME suite（`fasta-get-markov`）、`bedtools` 和 `samtools`。

## 流程

| 脚本 | 用途 |
| --- | --- |
| `scripts/workflows/promoter.sh` | 由基因组和 GFF3 分析启动子 |
| `scripts/workflows/intervals.sh` | ATAC / ChIP peak 或任意 FASTA |
| `scripts/workflows/elements.sh` | mRNA、exon、CDS 或 UTR 序列 |
| `scripts/workflows/pair.sh` | 在已有索引上换基因列表 |
| `scripts/workflows/sweep.sh` | 参数扫描 |

```bash
bash scripts/fetch_data.sh --reference                      # TAIR10，约 220 MB
bash scripts/workflows/promoter.sh -g my_clusters.txt       # 默认用 TAIR10 和 Franco-Zorrilla motif
bash scripts/workflows/intervals.sh -s peaks.fa -m motifs.meme -g clusters.txt
```

基因列表每行是 `cluster<TAB>gene`；只写基因名时，整份列表算作一个 cluster。每个脚本用 `-h` 列出全部选项；同一个字母含义一致（`-s` 序列、`-a` 注释、`-m` motif、`-g` 基因、`-c` IC 阈值、`-t` 线程）。

## 结果

`motif_output.txt` 每行是一个 cluster 和一对 motif，在 cluster 内按显著性排序：cluster 内同时带两个 motif 的基因数、背景中同时带两个 motif 的基因数、cluster 大小、超几何 raw p、BH / Bonferroni / 全局 Bonferroni 校正 p，以及对应基因。

同目录有热图和 `run.json`（参数、输入文件校验值、计数、耗时、版本）。详见 [docs/workflows.md](docs/workflows.md) 和 [docs/methods/pmet.md](docs/methods/pmet.md)。

## 网页应用

```bash
make fetch-data     # 参考基因组和预计算索引，约 16 GB
make admin-token    # 可选：启用 /admin
make up             # http://localhost:5960
```

服务器上用 `make deploy` 直接运行 CI 构建好的镜像，不用编译。部署配置在 `deploy/configure/`。见 [docs/deployment.md](docs/deployment.md) 和 [docs/email-setup.md](docs/email-setup.md)。

## 目录

```text
core/      Rust 索引和配对引擎（见 core/README.md）
scripts/   workflows/ 流程；indexing/、plotting/ Python；dev/ 工具
apps/      pmet_backend（FastAPI + Celery）、pmet_frontend（Next.js）
deploy/    docker compose、nginx、部署配置
data/      示例输入、基因列表、motif 库；下载内容也放这里
tests/     backend、pipeline、deploy、端到端
docs/      文档
results/   输出：app/（网页）、cli/（命令行）、tests/（测试）
```

## 开发

```bash
make test            # 引擎、单元测试、示例流程
make test-e2e-full   # 增加 TAIR10 启动子和元件流程
make help            # 其余目标
```

测试说明见 [tests/README.md](tests/README.md)，前后端接口约定见 [docs/api-contract.md](docs/api-contract.md)，全部文档见 [docs/README.md](docs/README.md)。
