# PMET — Paired Motif Enrichment Tool

**[English](#en) · [中文](#cn)**

<a id="en"></a>

PMET finds pairs of transcription factor motifs that occur together in the promoters (or other sequences) of your genes more often than expected. You give it a list of genes; it returns a table of motif pairs with p-values. An enriched pair is a lead to follow up; it does not show that the two factors bind or cooperate.

There are two ways to use it: the [command line](#commands), which needs no Docker, and the [web application](#web-application), which does.

## Install

| You need | For | How to get it |
| --- | --- | --- |
| Rust 1.88 or newer | compiling the engines | macOS: `brew install rust`; Linux: [rustup.rs](https://rustup.rs), plus `make` and a C compiler |
| Python 3 | running the workflows | usually there already |
| `matplotlib`, `pandas` | heatmaps only | `python3 -m pip install matplotlib pandas` |

```bash
git clone https://github.com/duocang/pmet_project.git
cd pmet_project
```

There is no separate build step: the first `./pmet` run compiles the engines.

## First run

The repository contains a small example, so this works right away:

```bash
./pmet pair -d data/examples/pair -g data/examples/pair/gene.txt
```

It ends with a summary line, and the table is in `results/cli/pair/motif_output.txt`:

```text
45 tests, 1 significant (Adjusted p-value (Bonf) <= 0.05), 17 gene rows not in the index -> results/cli/pair/motif_output.txt
```

## Which command do I need?

| You have | Command |
| --- | --- |
| genes from Arabidopsis or another species with a [pre-computed index](#pmet-fetch) | [`./pmet pair`](#pmet-pair) |
| genes, plus the genome and annotation of any species | [`./pmet promoter`](#pmet-promoter) |
| ATAC-seq or ChIP-seq peaks, or any other sequences | [`./pmet intervals`](#pmet-intervals) |
| genes, and you are interested in exons, CDS, UTRs or whole mRNAs | [`./pmet elements`](#pmet-elements) |
| a question about how parameters change the result | [`./pmet sweep`](#pmet-sweep) |

## Input files

| File | Format |
| --- | --- |
| gene list (`-g`) | one gene per line, as `cluster gene` (space or tab); a list of genes without clusters is treated as one cluster. `gene<TAB>cluster` is read too; the order is taken from the whole list, and where both columns hold genes the first is the cluster |
| genome (`-s`) | FASTA, may be `.gz` |
| annotation (`-a`) | GFF3 or GTF of the same assembly, may be `.gz` |
| motifs (`-m`) | MEME format; five plant libraries are in `data/motifs/`. RNA motifs are read too, but both strands are always scanned, so hits on the antisense strand count as well |

```text
salt_up AT5G59310
salt_up AT2G42560
heat_up AT5G12020
```

Gene names must be spelled as in the annotation. Files can be anywhere; relative paths start from the folder you are in.

## Commands

`./pmet <command> --help` prints the same options in the terminal. Each has a short and a long form: `-g my_genes.txt` and `--genes my_genes.txt` mean the same. Every option has a default unless marked *required*.

### `./pmet pair`

Tests a gene list against an index that already exists. This is the fastest way, and the one to use for further gene lists after a `promoter`, `intervals` or `elements` run.

```bash
./pmet fetch Arabidopsis_thaliana                                                # once: download the index
./pmet pair -d Arabidopsis_thaliana/CIS-BP2 -g my_genes.txt                      # pre-computed index, by name
./pmet pair -d results/cli/promoter/indexing -g my_genes.txt -o results/my_run   # index from an earlier run
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-d`, `--index` | index: a folder, or the name of a pre-computed one (`species/library`) | *required* |
| `-g`, `--genes` | gene list | *required* |
| `-o`, `--output` | folder for the results | `results/cli/pair` |
| `-c`, `--ic` | information content threshold, in bits: where hits of the two motifs overlap, they are dropped if both motifs have more than this in the shared bases | `4` |
| `-t`, `--threads` | threads | `4` |
| `-h`, `--help` | show the help | |

### `./pmet promoter`

Cuts the promoters out of a genome, scans them for motifs, then tests your gene list. Without `-s` and `-a` it uses Arabidopsis (TAIR10) and downloads it the first time, about 220 MB.

```bash
./pmet promoter -g my_genes.txt                                                          # Arabidopsis
./pmet promoter --genome genome.fa --annotation genes.gff3 --motifs motifs.meme --genes my_genes.txt --output my_run   # another species
./pmet promoter -g my_genes.txt -p 1500 -u No -t 8                                       # 1500 bp, without the 5' UTR
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-s`, `--genome` | genome | `data/reference/TAIR10.fasta` |
| `-a`, `--annotation` | annotation | `data/reference/TAIR10.gff3` |
| `-m`, `--motifs` | motifs | `data/motifs/Franco-Zorrilla_et_al_2014.meme` |
| `-g`, `--genes` | gene list | `data/genes/genes_cell_type_treatment.txt` |
| `-o`, `--output` | folder for the results | `results/cli/promoter` |
| `-i`, `--gene-id` | annotation attribute that holds the gene name | `gene_id=` |
| `-F`, `--gene-features` | genes to index: `all`, or `strict` for rows of type `gene` only | `all` |
| `-p`, `--length` | promoter length upstream of the transcription start, in bp | `1000` |
| `-G`, `--gap` | leave out this many bp next to the transcription start; above 0 this turns `-u` off | `0` |
| `-v`, `--overlap` | `NoOverlap` stops a promoter at the neighbouring gene, `AllowOverlap` does not | `NoOverlap` |
| `-u`, `--utr` | include the 5' UTR, up to its first intron: `Yes` or `No` | `Yes` |
| `-k`, `--max-hits` | most hits counted per motif and promoter | `5` |
| `-n`, `--top` | promoters kept per motif, at most a fifth of them all | `5000` |
| `-f`, `--pvalue` | p-value up to which a match counts as a motif hit | `0.05` |
| `-c`, `--ic` | information content threshold, as for `pair` | `4` |
| `-t`, `--threads` | threads | `4` |
| `-I`, `--index-only` | build the index only, without testing a gene list | off |
| `-K`, `--keep` | keep intermediate files | off |
| `-h`, `--help` | show the help | |

### `./pmet intervals`

The same for sequences you supply, such as ATAC-seq or ChIP-seq peaks. The list given with `-g` holds sequence names from the FASTA instead of genes.

```bash
./pmet intervals                                                               # runs the example data
./pmet intervals -s peaks.fa -m motifs.meme -g my_peaks.txt -o my_run
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-s`, `--sequences` | sequences, FASTA or `.gz` | `data/examples/intervals/intervals.fa` |
| `-m`, `--motifs` | motifs | `data/examples/intervals/motif_more.meme` |
| `-g`, `--genes` | list of sequence names | `data/examples/intervals/peaks.txt` |
| `-o`, `--output` | folder for the results | `results/cli/intervals` |
| `-k`, `--max-hits` | most hits counted per motif and sequence | `5` |
| `-n`, `--top` | sequences kept per motif, at most a fifth of them all | `5000` |
| `-f`, `--pvalue` | p-value up to which a match counts as a motif hit | `0.05` |
| `-c`, `--ic` | information content threshold, as for `pair` | `4` |
| `-t`, `--threads` | threads | `4` |
| `-h`, `--help` | show the help | |

### `./pmet elements`

The same for transcribed sequences instead of promoters: one sequence per gene.

```bash
./pmet elements -e 3UTR -g my_genes.txt
./pmet elements -e exon -S merged -g my_genes.txt -s genome.fa -a genes.gtf -m motifs.meme
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-e`, `--element` | `mRNA`, `exon`, `CDS`, `3UTR` or `5UTR` | `mRNA` |
| `-S`, `--strategy` | genes with several transcripts: `longest` takes the longest, `merged` combines them | `longest` |
| `-U`, `--keep-utr` | with `-e mRNA -S longest`: use the whole transcript, not only first to last coding base | off |
| `-N`, `--non-coding` | with `-e exon`: include non-coding genes and transcripts | off |
| `-s`, `--genome` | genome | `data/reference/TAIR10.fasta` |
| `-a`, `--annotation` | annotation | `data/reference/TAIR10.gff3` |
| `-i`, `--gene-id` | annotation attribute that holds the gene name | `gene_id=` |
| `-m`, `--motifs` | motifs | `data/motifs/Franco-Zorrilla_et_al_2014.meme` |
| `-g`, `--genes` | gene list; can be given several times | every list in `data/genes/` |
| `-o`, `--output` | folder for the results | `results/cli/elements/<strategy>_<element>` |
| `-k`, `--max-hits` | most hits counted per motif and gene | `5` |
| `-n`, `--top` | genes kept per motif, at most a fifth of them all | `5000` |
| `-f`, `--pvalue` | p-value up to which a match counts as a motif hit | `0.05` |
| `-c`, `--ic` | information content threshold, as for `pair` | `4` |
| `-t`, `--threads` | threads | `4` |
| `-K`, `--keep` | keep intermediate files | off |
| `-h`, `--help` | show the help | |

### `./pmet sweep`

Runs `promoter` for every combination of the values below and tests each gene list against each index. The values are environment variables, separated by spaces. Anything after `--` is passed on to `promoter` when it builds the index.

```bash
LENGTHS="500 1000" MAXKS="3 5" GENES="my_genes.txt" ./pmet sweep -t 8
LENGTHS="500 1000" MAXKS="5" ./pmet sweep -- -s genome.fa -a genes.gff3
```

| Option | Meaning | Default |
| --- | --- | --- |
| `-o`, `--output` | folder for the results | `results/cli/sweep` |
| `-c`, `--ic` | information content threshold | `4` |
| `-t`, `--threads` | threads | `8` |
| `-h`, `--help` | show the help | |
| `LENGTHS` | promoter lengths (`-p`) | `50 200 500 1000 1500 2500 5000` |
| `MAXKS` | hits per promoter (`-k`) | `1 2 3 4 5 6 7 8 9` |
| `TOPNS` | promoters per motif (`-n`) | `5000` |
| `GENES` | gene lists | the cell type, salt and heat lists in `data/genes/` |

### `./pmet fetch`

Downloads reference data. Files that are already there are skipped.

```bash
./pmet fetch --reference             # Arabidopsis genome and annotation, about 220 MB
./pmet fetch Arabidopsis_thaliana    # the same, plus the index of this species
./pmet fetch                         # everything, about 16 GB
```

Available species: `Arabidopsis_thaliana`, `Brachypodium_distachyon`, `Brassica_napus`, `Glycine_max`, `Hordeum_vulgare_goldenpromise`, `Hordeum_vulgare_Morex_V3`, `Hordeum_vulgare_R1`, `Hordeum_vulgare_v082214v1`, `Medicago_truncatula`, `Oryza_sativa_indica_9311`, `Oryza_sativa_indica_IR8`, `Oryza_sativa_indica_MH63`, `Oryza_sativa_indica_ZS97`, `Oryza_sativa_japonica_Ensembl`, `Oryza_sativa_japonica_Kitaake`, `Oryza_sativa_japonica_Nipponbare`, `Oryza_sativa_japonica_V7.1`, `Solanum_lycopersicum`, `Solanum_tuberosum`, `Triticum_aestivum`, `Zea_mays`.

The libraries of a species are the folders in `data/precomputed_indexes/<species>/`; for Arabidopsis `CIS-BP2`, `Franco-Zorrilla_et_al_2014`, `Jaspar_plants_non_redundant_2022`, `PlantTFDB` and `Plant_Cistrome_DB`.

## Results

`promoter` and `intervals` write two folders, `elements` one `pairing/` folder per gene list, and `pair` writes the second kind directly into `-o`:

```text
indexing/                 the index; reuse it with ./pmet pair -d
pairing/
  motif_output.txt        the result table
  plot/                   heatmaps and histograms
  run.json                parameters, input checksums, counts, run time, version
  genes_used_PMET.txt     rows of your list that were used
  genes_not_found.txt     rows whose gene is not in the index
  pmet.log                engine log
```

`motif_output.txt` has one row per cluster and motif pair:

| Column | Meaning | Example |
| --- | --- | --- |
| Cluster | the cluster from your gene list | `pericycle` |
| Motif 1, Motif 2 | the pair | `AHL12_3ARY`, `AHL20_3ARY` |
| Number of genes in cluster with both motifs | | `29` |
| Total number of genes with both motifs | in the whole index | `869` |
| Number of genes in cluster | | `451` |
| Raw p-value | hypergeometric test | `4.7e-04` |
| Adjusted p-value (BH) | corrected within the cluster, false discovery rate | `7.1e-03` |
| Adjusted p-value (Bonf) | corrected within the cluster, stricter | `7.1e-03` |
| Adjusted p-value (Global Bonf) | corrected over all clusters, strictest | `2.1e-02` |
| Genes | the cluster genes with both motifs | `AT1G10380;AT1G11460;…` |

Read the example like this: 29 of the 451 pericycle genes (6.4%) have both motifs, against 869 of all 26558 genes (3.3%). The adjusted p-values are below 0.05, so the pair is enriched.

## If something goes wrong

| Message | What to do |
| --- | --- |
| `cargo not found` | install Rust, then open a new terminal |
| `no gene in … is in the index universe` | the gene names differ from the annotation; compare them, and set `-i` to the attribute that holds your kind of name |
| `chromosome name mismatch` | genome and annotation are from different sources; use files of the same assembly |
| `refusing to overwrite …` | the folder given with `-o` contains other files; choose another one |
| `matplotlib / pandas not installed: no heatmaps` | the table is complete; install both packages if you want the plots |

## Web application

Needs Docker with Compose v2. On your own computer:

```bash
make up      # builds and starts it: http://localhost:5960
make down    # stops it
```

`make admin-token` enables the `/admin` page, and `make help` lists the other commands. For a server, see [docs/deployment.md](docs/deployment.md); for result emails, [docs/email-setup.md](docs/email-setup.md).

## Development

```bash
make test            # engines, unit tests, example workflows
make test-e2e-full   # adds the Arabidopsis runs
```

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

## License

[MIT](LICENSE)

---

<a id="cn"></a>

# PMET — 成对 motif 富集工具

PMET 找出在你的基因启动子（或其它序列）中，一起出现得比预期更频繁的转录因子 motif 对。输入一份基因列表，得到一张带 p 值的 motif 对表格。富集的 motif 对是值得跟进的线索，本身不能证明两个转录因子结合或协同。

有两种用法：[命令行](#命令)，不需要 Docker；[网页应用](#网页应用)，需要 Docker。

## 安装

| 需要 | 用途 | 怎么装 |
| --- | --- | --- |
| Rust 1.88 或更新版本 | 编译引擎 | macOS：`brew install rust`；Linux：[rustup.rs](https://rustup.rs)，另需 `make` 和 C 编译器 |
| Python 3 | 运行流程 | 一般系统已有 |
| `matplotlib`、`pandas` | 只用于热图 | `python3 -m pip install matplotlib pandas` |

```bash
git clone https://github.com/duocang/pmet_project.git
cd pmet_project
```

不用单独编译：第一次运行 `./pmet` 时会自动编译引擎。

## 第一次运行

仓库自带一份小示例，可以直接运行：

```bash
./pmet pair -d data/examples/pair -g data/examples/pair/gene.txt
```

最后一行是结果摘要，表格在 `results/cli/pair/motif_output.txt`：

```text
45 tests, 1 significant (Adjusted p-value (Bonf) <= 0.05), 17 gene rows not in the index -> results/cli/pair/motif_output.txt
```

## 该用哪个命令？

| 你手上有 | 命令 |
| --- | --- |
| 拟南芥或其它[有预计算索引](#pmet-fetch-1)的物种的基因 | [`./pmet pair`](#pmet-pair-1) |
| 任意物种的基因，以及它的基因组和注释 | [`./pmet promoter`](#pmet-promoter-1) |
| ATAC-seq 或 ChIP-seq 的 peak，或其它序列 | [`./pmet intervals`](#pmet-intervals-1) |
| 基因，但关心的是外显子、CDS、UTR 或整条 mRNA | [`./pmet elements`](#pmet-elements-1) |
| 想知道参数对结果的影响 | [`./pmet sweep`](#pmet-sweep-1) |

## 输入文件

| 文件 | 格式 |
| --- | --- |
| 基因列表（`-g`） | 每行一个基因，写成 `cluster 基因`（空格或 tab 分隔）；只写基因名时，整份列表算作一个 cluster。也能读 `基因<TAB>cluster`；列序按整份列表判断一次，两列都是基因时第一列当作 cluster |
| 基因组（`-s`） | FASTA，可以是 `.gz` |
| 注释（`-a`） | 与基因组同一版本的 GFF3 或 GTF，可以是 `.gz` |
| motif（`-m`） | MEME 格式；`data/motifs/` 里有五个植物 motif 库。也能读 RNA motif，但始终扫描双链，反义链上的命中也会计入 |

```text
salt_up AT5G59310
salt_up AT2G42560
heat_up AT5G12020
```

基因名要和注释里的写法一致。文件放在哪里都可以，相对路径从你当前所在的目录算起。

## 命令

`./pmet <命令> --help` 会在终端里列出同样的参数。每个参数都有短和长两种写法：`-g my_genes.txt` 和 `--genes my_genes.txt` 是一回事。除了标“必填”的，其余参数都有默认值。

### `./pmet pair`

用已有的索引分析一份基因列表。这是最快的方式；跑过 `promoter`、`intervals` 或 `elements` 之后，换基因列表也用它。

```bash
./pmet fetch Arabidopsis_thaliana                                                # 只需一次：下载索引
./pmet pair -d Arabidopsis_thaliana/CIS-BP2 -g my_genes.txt                      # 预计算索引，直接写名字
./pmet pair -d results/cli/promoter/indexing -g my_genes.txt -o results/my_run   # 之前生成的索引
```

| 参数 | 含义 | 默认值 |
| --- | --- | --- |
| `-d`, `--index` | 索引：目录，或预计算索引的名字（`物种/motif 库`） | 必填 |
| `-g`, `--genes` | 基因列表 | 必填 |
| `-o`, `--output` | 结果目录 | `results/cli/pair` |
| `-c`, `--ic` | 信息量（IC）阈值，单位 bit：两个 motif 的命中位置重叠时，如果重叠部分的信息量在两个 motif 中都超过它，就丢弃这些命中 | `4` |
| `-t`, `--threads` | 线程数 | `4` |
| `-h`, `--help` | 显示帮助 | |

### `./pmet promoter`

从基因组截取启动子，扫描 motif，再分析你的基因列表。不写 `-s` 和 `-a` 时使用拟南芥（TAIR10），第一次会自动下载，约 220 MB。

```bash
./pmet promoter -g my_genes.txt                                                          # 拟南芥
./pmet promoter --genome genome.fa --annotation genes.gff3 --motifs motifs.meme --genes my_genes.txt --output my_run   # 其它物种
./pmet promoter -g my_genes.txt -p 1500 -u No -t 8                                       # 1500 bp，不含 5' UTR
```

| 参数 | 含义 | 默认值 |
| --- | --- | --- |
| `-s`, `--genome` | 基因组 | `data/reference/TAIR10.fasta` |
| `-a`, `--annotation` | 注释 | `data/reference/TAIR10.gff3` |
| `-m`, `--motifs` | motif | `data/motifs/Franco-Zorrilla_et_al_2014.meme` |
| `-g`, `--genes` | 基因列表 | `data/genes/genes_cell_type_treatment.txt` |
| `-o`, `--output` | 结果目录 | `results/cli/promoter` |
| `-i`, `--gene-id` | 注释中保存基因名的属性 | `gene_id=` |
| `-F`, `--gene-features` | 索引哪些基因：`all` 为全部，`strict` 只要类型为 `gene` 的行 | `all` |
| `-p`, `--length` | 转录起点上游的启动子长度（bp） | `1000` |
| `-G`, `--gap` | 去掉紧邻转录起点的若干 bp；大于 0 时会关闭 `-u` | `0` |
| `-v`, `--overlap` | `NoOverlap` 让启动子在相邻基因处截止，`AllowOverlap` 不截止 | `NoOverlap` |
| `-u`, `--utr` | 是否包含 5' UTR（到第一个内含子为止）：`Yes` 或 `No` | `Yes` |
| `-k`, `--max-hits` | 每个 motif 在每个启动子中最多计入的命中数 | `5` |
| `-n`, `--top` | 每个 motif 保留的启动子数，最多为总数的五分之一 | `5000` |
| `-f`, `--pvalue` | 匹配的 p 值不超过它才算命中 | `0.05` |
| `-c`, `--ic` | 信息量阈值，同 `pair` | `4` |
| `-t`, `--threads` | 线程数 | `4` |
| `-I`, `--index-only` | 只建索引，不分析基因列表 | 关 |
| `-K`, `--keep` | 保留中间文件 | 关 |
| `-h`, `--help` | 显示帮助 | |

### `./pmet intervals`

分析你自己提供的序列，例如 ATAC-seq 或 ChIP-seq 的 peak。`-g` 的列表里写 FASTA 中的序列名，而不是基因名。

```bash
./pmet intervals                                                               # 运行示例数据
./pmet intervals -s peaks.fa -m motifs.meme -g my_peaks.txt -o my_run
```

| 参数 | 含义 | 默认值 |
| --- | --- | --- |
| `-s`, `--sequences` | 序列，FASTA 或 `.gz` | `data/examples/intervals/intervals.fa` |
| `-m`, `--motifs` | motif | `data/examples/intervals/motif_more.meme` |
| `-g`, `--genes` | 序列名列表 | `data/examples/intervals/peaks.txt` |
| `-o`, `--output` | 结果目录 | `results/cli/intervals` |
| `-k`, `--max-hits` | 每个 motif 在每条序列中最多计入的命中数 | `5` |
| `-n`, `--top` | 每个 motif 保留的序列数，最多为总数的五分之一 | `5000` |
| `-f`, `--pvalue` | 匹配的 p 值不超过它才算命中 | `0.05` |
| `-c`, `--ic` | 信息量阈值，同 `pair` | `4` |
| `-t`, `--threads` | 线程数 | `4` |
| `-h`, `--help` | 显示帮助 | |

### `./pmet elements`

分析转录出来的序列，而不是启动子；每个基因一条序列。

```bash
./pmet elements -e 3UTR -g my_genes.txt
./pmet elements -e exon -S merged -g my_genes.txt -s genome.fa -a genes.gtf -m motifs.meme
```

| 参数 | 含义 | 默认值 |
| --- | --- | --- |
| `-e`, `--element` | `mRNA`、`exon`、`CDS`、`3UTR` 或 `5UTR` | `mRNA` |
| `-S`, `--strategy` | 一个基因有多个转录本时：`longest` 取最长的，`merged` 合并全部 | `longest` |
| `-U`, `--keep-utr` | 配合 `-e mRNA -S longest`：用整条转录本，而不只是第一个到最后一个编码碱基 | 关 |
| `-N`, `--non-coding` | 配合 `-e exon`：也包含非编码的基因和转录本 | 关 |
| `-s`, `--genome` | 基因组 | `data/reference/TAIR10.fasta` |
| `-a`, `--annotation` | 注释 | `data/reference/TAIR10.gff3` |
| `-i`, `--gene-id` | 注释中保存基因名的属性 | `gene_id=` |
| `-m`, `--motifs` | motif | `data/motifs/Franco-Zorrilla_et_al_2014.meme` |
| `-g`, `--genes` | 基因列表，可以重复写多次 | `data/genes/` 里的全部列表 |
| `-o`, `--output` | 结果目录 | `results/cli/elements/<strategy>_<element>` |
| `-k`, `--max-hits` | 每个 motif 在每个基因中最多计入的命中数 | `5` |
| `-n`, `--top` | 每个 motif 保留的基因数，最多为总数的五分之一 | `5000` |
| `-f`, `--pvalue` | 匹配的 p 值不超过它才算命中 | `0.05` |
| `-c`, `--ic` | 信息量阈值，同 `pair` | `4` |
| `-t`, `--threads` | 线程数 | `4` |
| `-K`, `--keep` | 保留中间文件 | 关 |
| `-h`, `--help` | 显示帮助 | |

### `./pmet sweep`

对下面各个取值的每种组合运行一次 `promoter`，并用每份基因列表分析每个索引。取值用环境变量给出，以空格分隔。`--` 后面的内容会在建索引时传给 `promoter`。

```bash
LENGTHS="500 1000" MAXKS="3 5" GENES="my_genes.txt" ./pmet sweep -t 8
LENGTHS="500 1000" MAXKS="5" ./pmet sweep -- -s genome.fa -a genes.gff3
```

| 参数 | 含义 | 默认值 |
| --- | --- | --- |
| `-o`, `--output` | 结果目录 | `results/cli/sweep` |
| `-c`, `--ic` | 信息量阈值 | `4` |
| `-t`, `--threads` | 线程数 | `8` |
| `-h`, `--help` | 显示帮助 | |
| `LENGTHS` | 启动子长度（`-p`） | `50 200 500 1000 1500 2500 5000` |
| `MAXKS` | 每个启动子的命中数（`-k`） | `1 2 3 4 5 6 7 8 9` |
| `TOPNS` | 每个 motif 的启动子数（`-n`） | `5000` |
| `GENES` | 基因列表 | `data/genes/` 里的细胞类型、盐和热三份列表 |

### `./pmet fetch`

下载参考数据，已有的文件会跳过。

```bash
./pmet fetch --reference             # 拟南芥基因组和注释，约 220 MB
./pmet fetch Arabidopsis_thaliana    # 同上，再加这个物种的索引
./pmet fetch                         # 全部，约 16 GB
```

可选物种：`Arabidopsis_thaliana`、`Brachypodium_distachyon`、`Brassica_napus`、`Glycine_max`、`Hordeum_vulgare_goldenpromise`、`Hordeum_vulgare_Morex_V3`、`Hordeum_vulgare_R1`、`Hordeum_vulgare_v082214v1`、`Medicago_truncatula`、`Oryza_sativa_indica_9311`、`Oryza_sativa_indica_IR8`、`Oryza_sativa_indica_MH63`、`Oryza_sativa_indica_ZS97`、`Oryza_sativa_japonica_Ensembl`、`Oryza_sativa_japonica_Kitaake`、`Oryza_sativa_japonica_Nipponbare`、`Oryza_sativa_japonica_V7.1`、`Solanum_lycopersicum`、`Solanum_tuberosum`、`Triticum_aestivum`、`Zea_mays`。

每个物种有哪些 motif 库，看 `data/precomputed_indexes/<物种>/` 里的文件夹；拟南芥有 `CIS-BP2`、`Franco-Zorrilla_et_al_2014`、`Jaspar_plants_non_redundant_2022`、`PlantTFDB` 和 `Plant_Cistrome_DB`。

## 结果

`promoter` 和 `intervals` 会写出下面两个目录，`elements` 为每份基因列表各写一个 `pairing/` 子目录，`pair` 则把第二部分直接写进 `-o`：

```text
indexing/                 索引，之后可以用 ./pmet pair -d 重复使用
pairing/
  motif_output.txt        结果表格
  plot/                   热图和直方图
  run.json                参数、输入文件校验值、计数、耗时、版本
  genes_used_PMET.txt     列表中用到的行
  genes_not_found.txt     基因不在索引里的行
  pmet.log                引擎日志
```

`motif_output.txt` 每行是一个 cluster 和一对 motif：

| 列 | 含义 | 例子 |
| --- | --- | --- |
| Cluster | 基因列表里的 cluster | `pericycle` |
| Motif 1, Motif 2 | 这一对 motif | `AHL12_3ARY`、`AHL20_3ARY` |
| Number of genes in cluster with both motifs | cluster 中同时带两个 motif 的基因数 | `29` |
| Total number of genes with both motifs | 整个索引中同时带两个 motif 的基因数 | `869` |
| Number of genes in cluster | cluster 的基因数 | `451` |
| Raw p-value | 超几何检验 | `4.7e-04` |
| Adjusted p-value (BH) | 在 cluster 内校正，控制错误发现率 | `7.1e-03` |
| Adjusted p-value (Bonf) | 在 cluster 内校正，更严格 | `7.1e-03` |
| Adjusted p-value (Global Bonf) | 在所有 cluster 间校正，最严格 | `2.1e-02` |
| Genes | cluster 中同时带两个 motif 的基因 | `AT1G10380;AT1G11460;…` |

这个例子的读法：451 个 pericycle 基因中有 29 个（6.4%）同时带这两个 motif，而全部 26558 个基因中有 869 个（3.3%）。校正后的 p 值都小于 0.05，所以这对 motif 是富集的。

## 出问题时

| 提示 | 怎么办 |
| --- | --- |
| `cargo not found` | 安装 Rust，然后重新打开终端 |
| `no gene in … is in the index universe` | 基因名和注释里的写法不同；对比一下，并用 `-i` 指定保存这种名字的属性 |
| `chromosome name mismatch` | 基因组和注释来源不同；请用同一版本的文件 |
| `refusing to overwrite …` | `-o` 指定的目录里有其它文件；换一个目录 |
| `matplotlib / pandas not installed: no heatmaps` | 结果表格是完整的；需要图时再装这两个包 |

## 网页应用

需要 Docker 和 Compose v2。在自己的电脑上：

```bash
make up      # 构建并启动：http://localhost:5960
make down    # 停止
```

`make admin-token` 启用 `/admin` 页面，`make help` 列出其它命令。部署到服务器见 [docs/deployment.md](docs/deployment.md)，结果邮件见 [docs/email-setup.md](docs/email-setup.md)。

## 开发

```bash
make test            # 引擎、单元测试、示例流程
make test-e2e-full   # 再加上拟南芥的完整流程
```

```text
pmet       命令行入口
core/      Rust 引擎
scripts/   ./pmet 背后的流程脚本
apps/      网页的后端和前端
deploy/    Docker 配置
data/      示例、基因列表、motif 库、下载的数据
tests/     见 tests/README.md
docs/      方法和参考文档，目录见 docs/README.md
results/   PMET 的全部输出
```

## 许可证

[MIT](LICENSE)
