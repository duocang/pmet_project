# PMET — Paired Motif Enrichment Tool

**[English](#en) · [漢字](#hanzi)**

<a id="en"></a>

PMET finds pairs of transcription factor motifs that occur together in the promoters of your genes more often than expected. You give it a list of genes; it returns a table of motif pairs with p-values.

![PMET asks whether two motifs meet in your genes' promoters more often than in all promoters](docs/figures/pmet-question-en.svg)

## Start the website with Docker

You need [Docker](https://docs.docker.com/get-docker/) and `make`.

```bash
git clone https://github.com/duocang/pmet_project.git
cd pmet_project
make up
```

Then open **http://localhost:5960**. The first start builds everything and takes a few minutes; later ones are quick.

| To | Run |
| --- | --- |
| stop it | `make down` |
| update it | `git pull && make rebuild` |
| see what it is doing | `make logs` |
| add the species offered under "Use built-in species" | `./pmet fetch Arabidopsis_thaliana` |

## Start the website without Docker

```bash
./pmet web
```

Then open **http://localhost:5961**. `Ctrl-C` stops it. Uploads have no size limit here. The first start compiles the engines and installs the packages it needs.

You need Rust 1.88, Python 3.11, Node 20 and Redis, or newer. On a Mac: `brew install rust python node redis`.

## Use the command line only

No website and no Docker: this needs just Rust and Python 3. An analysis has two steps: **indexing** finds every motif in the promoters, **pairing** tests your genes against that index.

### Both steps

```bash
./pmet fetch --reference    # once: the Arabidopsis genome, about 220 MB

./pmet promoter \
  --genome data/reference/TAIR10.fasta \
  --annotation data/reference/TAIR10.gff3 \
  --motifs data/motifs/Franco-Zorrilla_et_al_2014.meme \
  --genes data/genes/immune_response.txt \
  --output results/cli/promoter \
  --length 1000 \
  --threads 4
```

| Option | Meaning |
| --- | --- |
| `--genome` | genome, FASTA |
| `--annotation` | where the genes are, GFF3 or GTF, for the same genome |
| `--motifs` | motif library, MEME format |
| `--genes` | your gene list, one `cluster gene` per line |
| `--output` | folder for the results |
| `--length` | how many bases before each gene count as its promoter |
| `--threads` | number of threads |

The values above are the defaults: for Arabidopsis, `./pmet promoter --genes my_genes.txt` is enough. The index is in `results/cli/promoter/indexing`, the result in `results/cli/promoter/pairing/motif_output.txt`.

### Pairing only

Once there is an index, another gene list takes seconds. This example is part of the repository and runs right away:

```bash
./pmet pair \
  --index data/examples/index \
  --genes data/examples/genes.txt \
  --output results/cli/pair \
  --ic 4 \
  --threads 4
```

| Option | Meaning |
| --- | --- |
| `--index` | the index, for example `results/cli/promoter/indexing` from above. Required |
| `--genes` | your gene list. Required |
| `--output` | folder for the results |
| `--ic` | how much two motif sites may overlap, in bits of information: sites that share more than this are not counted as a pair. Higher allows more overlap |
| `--threads` | number of threads |

For ATAC-seq or ChIP-seq peaks use `./pmet intervals`, which also does both steps.

## More

- [Commands](docs/commands.md): all options, input formats, how to read the result table, error messages
- [Run it on a server](docs/deployment.md) and [send result emails](docs/email-setup.md)
- [How PMET works](docs/methods/pmet.md) and [all documentation](docs/README.md)
- Tests: `make test`, described in [tests/README.md](tests/README.md)

License: [MIT](LICENSE)

---

<a id="hanzi"></a>

# PMET — 成对 motif 富集工具

PMET 找出在你的基因启动子中，一起出现得比预期更频繁的转录因子 motif 对。输入一份基因列表，得到一张带 p 值的 motif 对表格。

![PMET 问的是：两个 motif 在你的基因启动子里一起出现，是否比在全部启动子里更多](docs/figures/pmet-question-cn.svg)

## 用 Docker 启动网站

需要 [Docker](https://docs.docker.com/get-docker/) 和 `make`。

```bash
git clone https://github.com/duocang/pmet_project.git
cd pmet_project
make up
```

然后打开 **http://localhost:5960**。第一次启动要构建全部内容，需要几分钟，以后很快。

| 想要 | 运行 |
| --- | --- |
| 停止 | `make down` |
| 更新到新版本 | `git pull && make rebuild` |
| 查看运行日志 | `make logs` |
| 下载“使用内置物种”里的物种 | `./pmet fetch Arabidopsis_thaliana` |

## 不用 Docker 启动网站

```bash
./pmet web
```

然后打开 **http://localhost:5961**，按 `Ctrl-C` 停止。这样运行时，上传文件没有大小限制。第一次启动会编译引擎，并安装需要的软件包。

需要 Rust 1.88、Python 3.11、Node 20 和 Redis，或更新的版本。Mac 上可以这样装：`brew install rust python node redis`。

## 只用命令行

不需要网站，也不需要 Docker，只要有 Rust 和 Python 3。分析分两步：**建索引**，找出启动子里的每个 motif；**配对**，用索引检验你的基因。

### 两步一起跑

```bash
./pmet fetch --reference    # 只需一次：下载拟南芥基因组，约 220 MB

./pmet promoter \
  --genome data/reference/TAIR10.fasta \
  --annotation data/reference/TAIR10.gff3 \
  --motifs data/motifs/Franco-Zorrilla_et_al_2014.meme \
  --genes data/genes/immune_response.txt \
  --output results/cli/promoter \
  --length 1000 \
  --threads 4
```

| 参数 | 含义 |
| --- | --- |
| `--genome` | 基因组，FASTA 格式 |
| `--annotation` | 基因注释，GFF3 或 GTF，要和基因组同一版本 |
| `--motifs` | motif 库，MEME 格式 |
| `--genes` | 你的基因列表，每行写 `cluster 基因` |
| `--output` | 结果放在哪个目录 |
| `--length` | 基因上游多少个碱基算作启动子 |
| `--threads` | 线程数 |

上面的值就是默认值，所以分析拟南芥时只写 `./pmet promoter --genes my_genes.txt` 就够了。索引在 `results/cli/promoter/indexing`，结果在 `results/cli/promoter/pairing/motif_output.txt`。

### 只跑配对

有了索引以后，换一份基因列表只要几秒。下面的示例数据在仓库里，可以直接运行：

```bash
./pmet pair \
  --index data/examples/index \
  --genes data/examples/genes.txt \
  --output results/cli/pair \
  --ic 4 \
  --threads 4
```

| 参数 | 含义 |
| --- | --- |
| `--index` | 索引目录，比如上一步生成的 `results/cli/promoter/indexing`。必填 |
| `--genes` | 你的基因列表。必填 |
| `--output` | 结果放在哪个目录 |
| `--ic` | 两个 motif 的位点最多能重叠多少，用信息量（bit）衡量：重叠部分超过这个值，就不算一对。数值越大，允许的重叠越多 |
| `--threads` | 线程数 |

ATAC-seq 或 ChIP-seq 的 peak 用 `./pmet intervals`，它也是两步一起跑。

## 更多

- [命令大全](docs/commands.md#cn)：全部参数、输入格式、怎么读结果表格、报错怎么办
- [部署到服务器](docs/deployment.md)，[发送结果邮件](docs/email-setup.md)
- [PMET 的原理](docs/methods/pmet.md)，[全部文档](docs/README.md)
- 测试：`make test`，说明见 [tests/README.md](tests/README.md)

许可证：[MIT](LICENSE)
