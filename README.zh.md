# PMET — Paired Motif Enrichment Tool

[English](README.md)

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
