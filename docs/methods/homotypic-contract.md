# Homotypic output contract

**[English](#en) · [汉文](#cn)**

The exact files indexing must produce so pairing can consume them. This is the source-of-truth schema; [`scripts/indexing/check_homotypic_contract.py`](../../scripts/indexing/check_homotypic_contract.py) enforces it. Any refactor that touches the indexing stage must keep this contract intact.

---

<a id="en"></a>

## Contents

| | |
|---|---|
| [1. Why the contract exists](#en-1) | [4. Cross-file invariants](#en-4) |
| [2. Layout](#en-2) | [5. Heterotypic output (separate)](#en-5) |
| [3. File-by-file schema](#en-3) | [6. Plotting output](#en-6) |

<a id="en-1"></a>

## 1. Why the contract exists

### What "contract" means here

A **contract**, in software engineering, is just a written-down agreement between two pieces of code: "if you produce X in shape Y, I promise to read it; conversely, if you change shape Y without telling me, I'm allowed to break." It's the same idea as a function signature, an HTTP API spec, or a file format spec — but at the granularity of a *directory* of files.

PMET has two stages — indexing (the slow scan) and pairing (the per-cluster test) — that talk to each other through a directory on disk. The indexing stage **writes** a directory; the pairing binary **reads** that directory. They don't share memory or a function call. So the only thing keeping them in sync is an agreement on **what files exist, what columns they have, and what the values mean**. That agreement is this document.

### Why we have to write it down

The pairing binary (`build/pmet_pair`) assumes a fixed shape: four files at the top, plus one `fimohits/` subdirectory. If indexing writes the wrong shape — wrong column order, missing motif, gene IDs that don't agree across files — pairing fails *late*, in confusing ways: an error about a single file, or "0 enriched pairs" that's actually a silent data mismatch.

Codifying the contract here gives three concrete things:

1. **A target** for any new indexer (`pmet_index`, or anything someone writes next year) to satisfy. As long as the new indexer produces this shape, any existing pairing binary can consume its output.
2. **A fail-fast validator**: [`scripts/indexing/check_homotypic_contract.py`](../../scripts/indexing/check_homotypic_contract.py) runs at the end of every indexing pipeline and crashes immediately if the shape is wrong — rather than passing a bad index downstream and waiting for pairing to misbehave.
3. **A reference** for downstream consumers (the Python audit code, anyone reading an index manually with `head` / `awk`).

The contract is **flat**: only the four top-level files, the optional `segments.txt` and `fimohits/` are part of it. Pipelines may write other intermediate files (`memefiles/`, `genome_stripped.fa`, etc.) but **nothing outside the producing pipeline may rely on them** — they're scratch and could disappear in a refactor without warning.

<a id="en-2"></a>

## 2. Layout

```
$homotypic_output/
├── promoter_lengths.txt       required, deterministic
├── binomial_thresholds.txt    required, deterministic
├── IC.txt                     required, deterministic
├── universe.txt               required, deterministic
├── segments.txt               only if a sequence holds ambiguous bases
└── fimohits/
    └── <motif>.bin            required, one file per motif with a hit (older indexes: .txt)
```

<a id="en-3"></a>

## 3. File-by-file schema

### `promoter_lengths.txt`

- Columns (TAB-separated, **no header**):
  1. `gene_id` — string; must appear in `universe.txt`.
  2. `length` — positive integer; bp the gene contributes to the homotypic search space (gene-level after collapsing per-fragment lengths if applicable).
- One line per gene; gene IDs unique.
- Used by: `-p` argument to PMET pairing binaries.

### `binomial_thresholds.txt`

- Columns (TAB-separated, **no header**):
  1. `motif` — string; matches the basename of one file under `fimohits/`.
  2. `threshold` — float; the binomial score of the last promoter kept for this motif.
- One line per motif; motif names unique.
- Used by: `-b` argument to PMET pairing binaries.
- Row order: not enforced by the contract (pairing doesn't depend on it).

### `IC.txt`

- Columns (SPACE-separated, **no header**):
  1. `motif` — string; matches column 1 of `binomial_thresholds.txt`.
  2..N. `ic_<i>` — float; information content per motif column (one value per position).
- One line per motif; motif names unique.
- Used by: `-c` argument to PMET pairing binaries.
- **Row order**: stable; produced by `scripts/indexing/calculate_ic_from_meme.py` in `mode='w'` so subsequent runs do not append.

### `universe.txt`

- Format: one gene ID per line, no header, ASCII.
- Lines: unique gene IDs that survived the indexing universe filter (length ≥ minimum, valid coordinates, etc.).
- Used by: the workflows, to drop genes of the user's list that the index does not hold (exact match).

### `segments.txt` (optional)

- Written by `pmet_index` when a sequence holds ambiguous bases (N), such as the N that joins the fragments of an element; absent otherwise, and absent from indexes made before it existed.
- Columns (TAB-separated, **no header**): `gene_id`; the length of its sequence; the lengths of its stretches without ambiguous bases, comma-separated.
- One line per such gene; every gene must be in `promoter_lengths.txt`.
- Used by: pairing, which reads it from the index directory to count the same scannable sites as indexing did. Without the file every gene counts `length − width + 1` positions per strand.

### `fimohits/<motif>.bin` (older indexes: `.txt`)

- One file per motif listed in `binomial_thresholds.txt` (and therefore in `IC.txt`).
- Little-endian binary starting with `PMETBN01`: the motif name, the gene names, then start, stop, strand, score and p-value of every hit. The byte layout is in [`indexing-spec.md`](indexing-spec.md).
- Older indexes hold tab-separated text instead: `motif gene start stop strand score p-value`. Pairing reads both.
- The per-gene top-k and top-N filters are already applied. Pairing uses the strand to resolve overlapping hits.
- Used by: `-f $homotypic_output/fimohits` argument to PMET pairing binaries.

<a id="en-4"></a>

## 4. Cross-file invariants

These hold across the contract and are checked by the Python validator:

1. `set(motifs in binomial_thresholds.txt)` == `set(basenames of fimohits/*)`, and both are in `IC.txt`. A motif without any hit has only its `IC.txt` row.
2. `set(genes in promoter_lengths.txt)` ⊆ `set(genes in universe.txt)`.
3. Every gene mentioned in a `fimohits/` file is in `universe.txt`. The validator checks this for text files; pairing checks it for binary files when it loads them.
4. No empty files; no duplicate motif names; no duplicate gene names within a single file.

To run the validator manually on any homotypic directory:

```bash
python3 scripts/indexing/check_homotypic_contract.py path/to/homotypic_output/
```

**Needs** — `python3` only (standard library). The directory should already exist with the four files + `fimohits/`.

**Produces** — stdout report of pass / fail per invariant; exit 0 only if all four pass.

**How to read it** — non-zero exit + a failed invariant line names the offending file. Common failures: a motif in `binomial_thresholds.txt` has no corresponding file in `fimohits/` (its scan failed); a gene appears in a text hit file but not in `universe.txt` (the universe filter ran after FIMO and dropped it).

<a id="en-5"></a>

## 5. Heterotypic output (separate)

`$heterotypic_output/motif_output.txt` is the result of the pairing binary; it has its own 11-column TSV header explained in the [command reference](../commands.md#results).

<a id="en-6"></a>

## 6. Plotting output (heatmaps and histograms)

Pipelines that render heatmaps (all of them) write three PNGs per task: `heatmap.png`, `heatmap_overlap.png`, `heatmap_overlap_unique.png`. Histogram subdirectories (`histogram/`, `histogram_overlap/`, `histogram_overlap_unique/`) sit beside them.

When a task has insufficient significant pairs after filtering, only the histograms are written. This is data-driven and **not** a regression — the test data really has no significant pairs at the chosen IC threshold.

---

<a id="cn"></a>

## 目录

| | |
|---|---|
| [1. 为什么要这个契约](#cn-1) | [4. 跨文件不变量](#cn-4) |
| [2. 目录布局](#cn-2) | [5. Heterotypic 输出（另一份契约）](#cn-5) |
| [3. 逐文件 schema](#cn-3) | [6. 绘图输出](#cn-6) |

<a id="cn-1"></a>

## 1. 为什么要这个契约

### 这里的"契约"是什么意思

软件工程里所谓"**契约**"（contract），就是两段代码之间一份**写下来的约定**："你按 Y 形态产出 X，我就保证能读；反过来你不通知就改了 Y 形态，我可以坏给你看。" 跟函数签名、HTTP API spec、文件格式规范是同一个思路，只不过粒度是一**整个目录**的文件。

PMET 有两个阶段 —— indexing（重扫描）和 pairing（per-cluster 检验） —— 它们之间通过盘上一个目录来交流。indexing 阶段**写**这个目录；pairing 二进制**读**这个目录。它们不共享内存、不互相函数调用。所以让两者同步的唯一东西，就是一份关于**有哪些文件、什么列、值是什么含义**的约定。这份约定就是本文档。

### 为什么必须写下来

pairing 二进制（`build/pmet_pair`）假定一个固定形态：顶层 4 个文件 + 一个 `fimohits/` 子目录。indexing 若写出不符的形态 —— 列序错、缺 motif、跨文件 gene ID 不一致 —— pairing 会**很晚才挂**、报错也费解：可能是针对某个文件的报错，也可能是"0 个富集对"——其实是数据没对上，silently 出了错。

把契约写在这里能给三样具体东西：

1. **一个目标**：任何新写的 indexer（`pmet_index`，或明年某人新写的）都按这份形态产出，现有任何 pairing 二进制都能消费。
2. **一份 fail-fast validator**：[`scripts/indexing/check_homotypic_contract.py`](../../scripts/indexing/check_homotypic_contract.py) 在每条 indexing pipeline 末尾跑一次，形态不对立刻挂 —— 而不是把坏索引传到下游、等 pairing 出怪事。
3. **一份参考**：给下游消费者（Python 审计代码、用 `head` / `awk` 手翻索引的人）。

契约是**扁平**的：只有那 4 个顶层文件、可选的 `segments.txt` 和 `fimohits/` 算契约的一部分。Pipeline 写其它中间文件（`memefiles/`、`genome_stripped.fa` 等）随意，但**写它们的那条 pipeline 之外，谁都不能依赖** —— 那些是 scratch，下次重构可能不打招呼就消失。

<a id="cn-2"></a>

## 2. 目录布局

```
$homotypic_output/
├── promoter_lengths.txt       必需，确定性
├── binomial_thresholds.txt    必需，确定性
├── IC.txt                     必需，确定性
├── universe.txt               必需，确定性
├── segments.txt               仅当有序列含歧义碱基时存在
└── fimohits/
    └── <motif>.bin            必需，每个有命中的 motif 一份（旧索引为 .txt）
```

<a id="cn-3"></a>

## 3. 逐文件 schema

### `promoter_lengths.txt`

- 列（TAB 分隔，**无表头**）：
  1. `gene_id` —— 字符串；必须在 `universe.txt` 里。
  2. `length` —— 正整数；该基因贡献给 homotypic 搜索空间的 bp 数（涉及拆段时，这里给的是 gene 层级合并后的总长）。
- 每基因一行；gene ID 唯一。
- 谁用：PMET pairing 二进制的 `-p` 参数。

### `binomial_thresholds.txt`

- 列（TAB 分隔，**无表头**）：
  1. `motif` —— 字符串；与 `fimohits/` 下某个文件的 basename 对应。
  2. `threshold` —— 浮点；该 motif 保留的最后一个启动子的 binomial 得分。
- 每 motif 一行；motif 名唯一。
- 谁用：PMET pairing 二进制的 `-b` 参数。
- 行序：契约不强制（pairing 不依赖）。

### `IC.txt`

- 列（**空格**分隔，**无表头**）：
  1. `motif` —— 字符串；与 `binomial_thresholds.txt` 第 1 列匹配。
  2..N. `ic_<i>` —— 浮点；motif 每一列的信息量（每位置一个值）。
- 每 motif 一行；motif 名唯一。
- 谁用：PMET pairing 二进制的 `-c` 参数。
- **行序**：稳定；由 `scripts/indexing/calculate_ic_from_meme.py` 以 `mode='w'` 写出，重跑不 append。

### `universe.txt`

- 格式：每行一个 gene ID，无表头，ASCII。
- 行：indexing universe 过滤后留下的、唯一的 gene ID（长度 ≥ 最小值、坐标合法等）。
- 谁用：各流程在配对之前用它去掉基因列表里索引没有的基因（完全匹配）。

### `segments.txt`（可选）

- 有序列含歧义碱基（N，例如元件流程里连接各片段的 N）时由 `pmet_index` 写出；否则不存在，旧索引里也没有。
- 列（TAB 分隔，**无表头**）：`gene_id`；序列长度；各无歧义段的长度，逗号分隔。
- 每个这样的基因一行；基因必须在 `promoter_lengths.txt` 里。
- 谁用：pairing 从索引目录读取它，按与 indexing 相同的可扫描位点数重新打分。没有该文件时，每个基因每条链按 `length − width + 1` 个位置计算。

### `fimohits/<motif>.bin`（旧索引为 `.txt`）

- 每个 `binomial_thresholds.txt`（与 `IC.txt`）里列出的 motif 一份。
- 小端二进制，以 `PMETBN01` 开头：依次是 motif 名、基因名，以及每个命中的起点、终点、链、得分和 p 值。字节布局见 [`indexing-spec.md`](indexing-spec.md)。
- 旧索引是 TAB 分隔的文本：`motif gene start stop strand score p-value`。pairing 两种都能读。
- 每个基因的 top-k 和 top-N 过滤已经做完。pairing 用链方向判断重叠的命中。
- 谁用：PMET pairing 二进制的 `-f $homotypic_output/fimohits` 参数。

<a id="cn-4"></a>

## 4. 跨文件不变量

下面这些跨文件成立，由 Python validator 检查：

1. `set(binomial_thresholds.txt 的 motifs)` == `set(fimohits/* 的文件名)`，且都在 `IC.txt` 里。没有任何命中的 motif 只在 `IC.txt` 里有一行。
2. `set(promoter_lengths.txt 的 genes)` ⊆ `set(universe.txt 的 genes)`。
3. `fimohits/` 文件里出现的每个 gene 都在 `universe.txt` 里。文本文件由 validator 检查，二进制文件由 pairing 加载时检查。
4. 文件不能空；motif 名不能重；同一个文件内 gene 名不能重。

手动对任意 homotypic 目录跑 validator：

```bash
python3 scripts/indexing/check_homotypic_contract.py path/to/homotypic_output/
```

**需要** —— 仅 `python3`（标准库）。目录里必须已经有那 4 个文件和 `fimohits/`。

**产出** —— stdout 逐项不变量的 pass / fail 报告；只有 4 项全过 exit 0。

**怎么解读** —— 退出非 0 + 某条不变量 fail 的行会指出有问题的文件。常见失败：`binomial_thresholds.txt` 里某个 motif 在 `fimohits/` 里没有对应文件（扫描失败）；文本命中文件里的 gene 不在 `universe.txt` 里（universe 过滤是在 FIMO 之后跑的、把它丢了）。

<a id="cn-5"></a>

## 5. Heterotypic 输出（另一份契约）

`$heterotypic_output/motif_output.txt` 是 pairing 二进制的产物；它自己的 11 列 TSV 表头见[命令大全](../commands.md#结果)。

<a id="cn-6"></a>

## 6. 绘图输出（heatmap 和直方图）

会渲染 heatmap 的 pipeline（全部流程）每个任务写 3 张 PNG：`heatmap.png`、`heatmap_overlap.png`、`heatmap_overlap_unique.png`。直方图子目录（`histogram/`、`histogram_overlap/`、`histogram_overlap_unique/`）放在它们旁边。

过滤之后没有足够多的显著 pair 时，只写直方图。这是数据驱动的，**不是**回归 —— 测试数据在选定的 IC 阈值下确实没有显著 pair。
