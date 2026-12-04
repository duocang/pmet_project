# 引擎审查、修复与重写报告（2026-12-04）

工作在 `feat/engines` 分支上完成，该分支叠在 `refactor/layout`（`2cc975e`）之上。`refactor/layout` 此前单独移植过下面第 1、2 条的修复，本分支用本报告描述的实现取代了它。

## 之后的变化

C 和 C++ 实现已经删除，`core/` 只保留 Rust：`common/`、`indexing/`（`pmet_index`）、`pairing/`（`pmet_pairing`），流水线、后端和 Dockerfile 都改用这两个程序（见 [core/README.md](../../core/README.md)）。下文是删除前的记录，其中的 C/C++ 目录、二进制和构建命令只能在 git 历史里找到。

切换后在 Linux arm64 的后端镜像里复验时发现：`round10` 用平台的 `pow(10, e)`，glibc 在 e=23 和 e=210 上给出的不是最接近的双精度数，使部分二进制 hit 文件里的 p 值末位与 macOS 不同。现已改为取最接近值（与原 golden 一致），规格和参考实现同步修改。修复后后端镜像构建、golden 检查、Rust 单测和 4 个端到端工作流在 Linux arm64 上通过。x86_64 仍未验证。

## 先看这几条

1. **`main` 缺 `dev` 上的三个 pairing 修复**（链方向、cluster 之间残留上一个 p 值、cluster 重复基因行）。本分支已带上，`refactor/layout` 现在也有。在 Franco-Zorrilla 全库、6 个 cluster 上，缺这些修复时 37968 行里有 14034 行的 universe 基因数不对，803 行在 cluster 命中为 0 时仍报出小于 1 的 p 值；`BH < 0.05` 的对数都是 535，但各有 11 对不同。
2. **原版 indexing 在回文位点上随机选链。** 同一位置正反链 p 值相同时由平台的 `qsort` 决定，Franco-Zorrilla 全量约 15% 的 hit 行受影响，macOS 和 Linux 可能不同。pairing 按链计算 IC，所以结果会变：在已带 `dev` 修复的 pairing 上，798 行 universe 基因数不同，`BH < 0.05` 的集合有 3 对消失、4 对新增。**用旧索引得出的结果建议重建索引后复核。**
3. **默认引擎没有切换。** 流水线和 Docker 仍用 `build/indexing_fimo_fused`（已修复，快约 2 倍）和 `build/pairing_parallel`。精简版 C 和 Rust 版已验证可用，但没有接进流水线。
4. **只在 macOS arm64 上验证过。** Linux、x86_64、Docker 镜像和 Web 栈都没有跑。

## 交付物

| 内容 | 位置 | 产物 |
|---|---|---|
| 精简版 C indexing（扫描 + 打分，无 vendored FIMO） | `core/indexing_lean` | `build/pmet_index_c` |
| Rust indexing | `core/indexing_rs` | `build/pmet_index` |
| 修复并优化的 C++ pairing | `core/pairing` | `build/pairing_parallel` |
| Rust pairing | `core/pairing_rs` | `build/pmet_pairing` |
| 修复后的融合版 indexing | `core/indexing` | `build/indexing_fimo_fused` |
| 行为规格 | [indexing-spec](../methods/indexing-spec.md)、[pairing-spec](../methods/pairing-spec.md) | |
| 参考实现、修正版 C++ 打分器、golden | [tests/oracle](../../tests/oracle/README.md) | |

```bash
make build
PATH="$HOME/.local/share/pmet-rust/bin:$PATH" make build-rust
make test-oracle
PATH="$HOME/.local/share/pmet-rust/bin:$PATH" make test-oracle-rust
```

Rust 工具链（1.100.1）是用 conda 装进独立目录 `~/.local/share/pmet-rust` 的，没有改 shell 配置，删掉该目录即卸载。两个 crate 只用标准库，没有下载任何依赖。

## 正确性怎么判定

不以任何现有实现为准。先把方法写成规格，再按规格写朴素的 Python 参考实现作裁判，并用本机 `meme fimo` 5.5.9 交叉验证。

- 参考实现的扫描结果与 `meme fimo` 在 605 万个 hit 上一致（位置、链，以及打印精度内的 score 和 p 值）。
- 修正版 C++ 打分器喂入全精度 hit 时，与参考实现的打分逐字节一致。
- 全量 demo（26558 个启动子 × 113 motif）：参考实现、融合版、精简版 C、Rust 版逐字节一致。
- 同一数据上与 `meme fimo` + 修正版 C++ 的标准答案一致率：修复后 99.87%，修复前 74.18%。余下的差异来自 `fimo` 只打印 3 位有效数字。
- pairing：C++、Rust、Python 参考实现在默认、`-x 1`、`-m`、`-i` 下逐字节一致；4 个 TAIR10 工作流的 pairing 结果也经参考实现复核。

## 修掉的问题

| 问题 | 后果 | 范围 |
|---|---|---|
| 回文位点链方向由 `qsort` 决定 | 见上 | indexing |
| `1 − CDF` 精度相消 | 长 motif 的极显著启动子被截掉 hit（例：应保留 5 个，只剩 2 个） | indexing、pairing |
| `promoter.sh -P` 直接报错；pairing 也不按 Poisson 复算 | Poisson 模式不可用 | indexing、流水线 |
| 链方向、残留 p 值、重复基因行 | 见上 | pairing（来自 `dev`） |
| 阈值经 `float` 读入 | 边界基因判定错误 | pairing |
| 参数错误返回 0；motif 文件读取失败被忽略；NUL 字节静默截断 | 静默给出不完整结果 | pairing |
| FASTA 重名区间被扫两遍（自带 intervals demo 有 6 个） | 这些区间 hit 翻倍 | indexing |
| 文本输出和阈值文件追加写；失败的重跑留下旧阈值 | 目录看似完整，内容混杂 | indexing |
| 列出长度小于实际序列时得分变成 0（最显著） | 错误结果 | indexing |
| arm64 的 FMA 改变 p 值末位 | 跨平台结果不一致 | 全部 |

`tests/e2e/expected.json` 的指纹因这些修复而更新。文档 `pmet.md` 里“按 IC 丢弃 motif”的描述与代码不符，已改正。

## 性能

Apple M1 Pro，8 线程，机器上另有负载（load 约 8–11）。CPU 时间比墙钟更稳定。

| indexing | 原版 | 修复后融合版 | 精简版 C | Rust |
|---|---|---|---|---|
| Franco-Zorrilla（113 motif）墙钟 | 33.3 s | 16.6 s | 1.7 s | 1.1 s |
| 同上 CPU / 峰值内存 | 237 s / 574 MB | 116 s / 694 MB | 11.7 s / 81 MB | 7.4 s / 132 MB |
| CIS-BP2（783 motif）墙钟 | 249 s | 125 s | 12.4 s | 7.5 s |
| 同上 CPU / 峰值内存 | 1891 s / 1.0 GB | 948 s / 1.6 GB | 97 s / 85 MB | 58 s / 135 MB |

| pairing，CIS-BP2，6 个 cluster | 原版 | 带 `dev` 修复 | 优化后 C++ | Rust |
|---|---|---|---|---|
| 墙钟 | 39.8 s | 39.1 s | 13.4 s | 3.5 s |
| CPU / 峰值内存 | 275 s / 1.5 GB | 276 s / 1.5 GB | 91 s / 1.1 GB | 27 s / 0.4 GB |

## 验证结果

- `make test-oracle test-oracle-rust`：134 项通过。
- 三个 indexer 的全量 demo golden 通过。
- `make test-core`（pairing 79、indexing 38）、`make test-unit`（29 个文件）、4 个端到端工作流（含 TAIR10）通过。
- ThreadSanitizer 跑并行 pairing 无告警；独立评审用 ASan、UBSan、TSan 和畸形输入没有发现内存安全或数据竞争问题，指出的静默错误已修复并加了错误路径测试。

## 版权

Rust indexing 由单独的实现过程完成，只依据规格和测试数据，没有读取任何 MEME/FIMO 源码。需要注意两点：规格是读过源码的一方写的，并包含为保持数值一致所需的常数（如 `1.44269504`、缩放范围 1000）；精简版 C 的作者读过源码，不应当作独立实现。另外，只要仓库和镜像里还带着 `core/indexing`，UW 版权问题就仍然存在。是否足以主张独立实现，需要懂许可证的人确认。

## 需要你决定的方法学问题（没有改）

1. **cluster Bonferroni 用的是 `p × cluster 基因数`。** 一个 cluster 内的检验次数是 motif 对数，这一列并不控制任何错误率。建议改定义或在论文和文档里换个名字。
2. **启动子得分偏乐观。** 用前 m 个 p 值的几何平均当单位点概率，再对各前缀取最小且不校正。它适合当排序分，不是校准过的 p 值。
3. **位点总数包含含 N 的窗口**，这些窗口从未扫描，N 多的启动子被惩罚。
4. **pairing 总按双链复算**，`--norc` 建的索引不适用。

## 已知残留

- 融合版给反链单独算 p 值表，Plant Cistrome 全量上有 2 行第 10 位有效数字与另外三个实现不同。
- 融合版的其他限制：序列名超过约 100 个字符会找不到长度；超过 `w=` 的多余矩阵行不报错。精简版和 Rust 版没有这些问题。
- 某个 motif 完全没有命中时不写文件，`run_homotypic.py` 的文件数检查会失败（原有行为）。
- 精简版 C 在很大的 `--topk`（上千）下明显变慢。
- MinHash 默认值没有重新校准。
- `ref_pairing.py` 只适合合法输入，部分畸形输入会挂起或放行。

## 建议的下一步

在 Linux 和 Docker 里跑一遍 golden；通过后把默认引擎切到 Rust 或精简版 C，并删除 vendored FIMO。
