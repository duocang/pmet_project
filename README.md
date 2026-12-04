# PMET — Paired Motif Enrichment Tool

**[English](#en) · [中文](#cn)**

<a id="en"></a>

PMET finds pairs of transcription factor motifs that occur together in the promoters of your genes more often than expected. You give it a list of genes; it returns a table of motif pairs with p-values.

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

Then open **http://localhost:5961**. `Ctrl-C` stops it. The first start compiles the engines and installs the packages it needs.

You need Rust 1.88, Python 3.11, Node 20 and Redis, or newer. On a Mac: `brew install rust python node redis`.

## Use the command line only

No website and no Docker: this needs just Rust and Python 3. The example is part of the repository.

```bash
./pmet pair \
  -d data/examples/pair \
  -g data/examples/pair/gene.txt \
  -o results/cli/pair \
  -c 4 \
  -t 4
```

| Option | Meaning |
| --- | --- |
| `-d` | the index: a folder that records where each motif occurs in the promoters. Required |
| `-g` | your gene list, one `cluster gene` per line. Required |
| `-o` | folder for the results |
| `-c` | how much two motif sites may overlap, in bits of information: sites that share more than this are not counted as a pair. Higher allows more overlap |
| `-t` | number of threads |

The last three can be left out; the values above are the defaults.

The result is in `results/cli/pair/motif_output.txt`. For your own genes:

| You have | Command |
| --- | --- |
| Arabidopsis genes | `./pmet promoter -g my_genes.txt` |
| genes of another species | `./pmet promoter -s genome.fa -a genes.gff3 -g my_genes.txt` |
| ATAC-seq or ChIP-seq peaks | `./pmet intervals -s peaks.fa -m motifs.meme -g my_peaks.txt` |

## More

- [Commands](docs/commands.md): all options, input formats, how to read the result table, error messages
- [Run it on a server](docs/deployment.md) and [send result emails](docs/email-setup.md)
- [How PMET works](docs/methods/pmet.md) and [all documentation](docs/README.md)
- Tests: `make test`, described in [tests/README.md](tests/README.md)

License: [MIT](LICENSE)

---

<a id="cn"></a>

# PMET — 成对 motif 富集工具

PMET 找出在你的基因启动子中，一起出现得比预期更频繁的转录因子 motif 对。输入一份基因列表，得到一张带 p 值的 motif 对表格。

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

然后打开 **http://localhost:5961**，按 `Ctrl-C` 停止。第一次启动会编译引擎，并安装需要的软件包。

需要 Rust 1.88、Python 3.11、Node 20 和 Redis，或更新的版本。Mac 上可以这样装：`brew install rust python node redis`。

## 只用命令行

不需要网站，也不需要 Docker，只要有 Rust 和 Python 3。示例数据在仓库里，可以直接运行：

```bash
./pmet pair \
  -d data/examples/pair \
  -g data/examples/pair/gene.txt \
  -o results/cli/pair \
  -c 4 \
  -t 4
```

| 参数 | 含义 |
| --- | --- |
| `-d` | 索引目录，记录每个 motif 出现在哪些启动子的什么位置。必填 |
| `-g` | 你的基因列表，每行写 `cluster 基因`。必填 |
| `-o` | 结果放在哪个目录 |
| `-c` | 两个 motif 的位点最多能重叠多少，用信息量（bit）衡量：重叠部分超过这个值，就不算一对。数值越大，允许的重叠越多 |
| `-t` | 线程数 |

后三个可以不写，上面的值就是默认值。

结果在 `results/cli/pair/motif_output.txt`。分析自己的基因：

| 你手上有 | 命令 |
| --- | --- |
| 拟南芥基因 | `./pmet promoter -g my_genes.txt` |
| 其它物种的基因 | `./pmet promoter -s genome.fa -a genes.gff3 -g my_genes.txt` |
| ATAC-seq 或 ChIP-seq 的 peak | `./pmet intervals -s peaks.fa -m motifs.meme -g my_peaks.txt` |

## 更多

- [命令大全](docs/commands.md#cn)：全部参数、输入格式、怎么读结果表格、报错怎么办
- [部署到服务器](docs/deployment.md)，[发送结果邮件](docs/email-setup.md)
- [PMET 的原理](docs/methods/pmet.md)，[全部文档](docs/README.md)
- 测试：`make test`，说明见 [tests/README.md](tests/README.md)

许可证：[MIT](LICENSE)
