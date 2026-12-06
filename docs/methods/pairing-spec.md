# PMET pairing 实现规格

本文是 pairing（motif 对共现富集）的可实现规格。任何实现（Rust 引擎、Python 参考实现）都必须按本文产出逐字节一致的结果文件。数值函数与 [indexing-spec.md](indexing-spec.md) 共用定义。

## 1. 命令行

```
<pairing> [选项]
  -d DIR   索引目录，默认 .
  -g FILE  基因列表，默认 input.txt（路径不拼接 -d）
  -i F     IC 阈值，默认 4
  -t N     线程数，默认 16，N >= 1
  -p NAME  默认 promoter_lengths.txt   （相对 -d）
  -b NAME  默认 binomial_thresholds.txt（相对 -d）
  -c NAME  默认 IC.txt                 （相对 -d）
  -f NAME  默认 fimohits/              （相对 -d）
  -o DIR   输出目录，默认 ./，结果文件为 DIR/temp_results.txt
  -s FILE  接受并忽略
  -h       帮助
```

`DIR/segments.txt` 存在时一并读取（含歧义碱基的序列，见 3.2 的重新打分）；它没有对应的选项。

未知选项、缺值、非法数字（含非有限的 `-i`）报错退出（非零状态；`-h` 退出 0）。开始时删除输出目录里旧的 `temp_results.txt`。输入文本含 NUL 字节报错。二进制命中文件的文件头标记为单链（`--norc`）的 motif 按单链计位点数，其余按双链。文本命中文件和旧版二进制索引不记录扫描方式，这样的 `--norc` 索引不受支持、也无法直接识别；当未标记为单链的 motif 的所有 hit 都在 `+` 链时向 stderr 打印一条警告（含 `--norc` 字样），运行照常继续。进度信息写 stdout/stderr，格式不限。任何读写失败都以非零状态退出，且不留下看似完整的结果文件。

## 2. 输入与校验

- promoter_lengths：每个非空行前两列 `<gene> <length>`，length 为正整数；基因名重复报错。universe 大小 `N` = 基因数。基因按名字字节序编号 0..N−1。
- binomial_thresholds：每行 `<motif> <threshold>`，按 double 解析（不得经过 float）；motif 重复报错。
- IC.txt：每行 `<motif> <ic_1> ... <ic_w>`；motif 重复报错；忽略空行。
- 基因列表：每个非空行前两列 `<cluster> <gene>`，只有一列报错；基因不在 universe 报错；同一 cluster 内重复行只算一次；至少要有一个 cluster。cluster 名含 `/` 报错。
- fimohits 目录：所有不以 `.` 开头的文件，扩展名须为 `.txt` 或 `.bin`（4 个字符）。按去掉扩展名后的文件名字节序排列，这个顺序决定 motif 下标。内容以 `PMETBN01` 开头的按二进制读（格式见 indexing-spec 第 6 节），否则按文本读：每个非空行至少 7 列 `motif gene start stop strand score pval`（空白分隔，后续列忽略）。
- motif 名取文件内容；一个文件内必须唯一；两个文件同名报错。宽度 `w = stop − start + 1`，文件内所有 hit 必须一致且 >= 1。strand 必须是 `+` 或 `-`。0 < pval <= 1。坐标从 1 起，须满足 `1 <= start` 且 `stop <= L`（`L` 为该基因的启动子长度）。同一基因上起点和链都相同的 hit 出现两次报错。基因必须在 universe 中。没有任何 hit 的文件报错。
- 每个 motif 必须同时在 IC.txt 和 binomial_thresholds 中，IC 个数等于 w。
- 没有任何 fimohits 文件报错；只有一个 motif 也报错，因为没有可检验的 motif 对。

## 3. 单个 motif 对 (i < j)

候选基因 = 两个 motif 都有 hit 的基因。对每个候选基因，设 `H1`、`H2` 为各自的 hit，`L` 为启动子长度。

### 3.1 冲突判定

对所有 `(h1, h2) ∈ H1 × H2`：闭区间没有公共坐标则不冲突。若一方区间包含另一方（含完全相同）则冲突。否则为部分重叠，重叠长度 `o`；记起点较小者为“低端 hit”所在一侧：

- 起点较大的那个 hit 贡献它的**基因组低端** `o` 个碱基；起点较小的那个贡献它的**基因组高端** `o` 个碱基。
- hit 在 `+` 链：基因组低端对应 PWM 前 `o` 列，高端对应后 `o` 列。`−` 链相反。
- 令 `P[k] = Σ_{t<k} ic_t`（从左到右累加），前 `o` 列之和 = `P[o]`，后 `o` 列之和 = `P[w] − P[w−o]`。
- 两侧之和的较小者 **严格大于** IC 阈值时冲突。

包含关系不看 IC，这也是有意的。它的代价是：短 motif 落在长 motif 的无信息间隔区内（例如二分型 motif 的两个半位点之间）也被判冲突。改成“包含时同样比较共享碱基上的 IC”试过，不采用：在拟南芥预计算索引和 `data/genes/immune_response.txt` 上，Franco-Zorrilla 库无变化，JASPAR 有 5.8% 的 motif 对 `K` 改变，CIS-BP2 有 22.4%；变化最大的是同一家族的冗余 motif，例如 DOF2.4（宽 7，总 IC 4.1）与 MNB1A（宽 5，总 IC 8.6）的 `K` 从 47 变成 2098。信息量分散或偏弱的 motif 在几列共享碱基上达不到阈值，IC 规则认不出它们是同一位点，无条件的包含规则正好兜住这种情况。

冲突对中的两个 hit 都被丢弃（判定基于原始 hit 集合，与处理顺序无关）。

不再尝试其它组合，这是有意的保守设计。例：两个 motif 在同一基因的 10–13 和 100–103 都有 hit，四个 hit 全部冲突、全部丢弃，基因被排除，尽管 motif 1 的 10–13 与 motif 2 的 100–103 并不重叠。这种情形多见于同一家族的相似 motif，此时无法区分“两个因子各占一处”和“同一个因子占两处”；若按交叉组合放行，一个 motif 自身成簇富集就会让它与所有相似 motif 的配对都显著。代价是这类基因被漏计，只会少报，不会多报。

### 3.2 基因去留

- 任一 motif 的 hit 被丢光：排除。
- 没有任何 hit 被丢：保留。索引中每个基因的得分都视为已通过阈值，不重新计算：文本格式的 pval 只有 11 位有效数字，旧版索引器的舍入也不同，重算会比阈值高出约 1e-6 到 1e-3（相对值），不能据此拒绝索引。
- 否则，丢了 hit 的 motif 用幸存 hit 重新打分，得分须满足 `score <= threshold × (1 + 1e-12)`；没丢 hit 的一方得分未变，直接视为通过。两方都通过才保留。

重新打分：幸存 hit 按 pval 升序，按 indexing-spec 第 5 节第 3–5 步计算：位点数与 indexing 相同，`n = 2 × pos`，二进制命中文件的文件头标记为单链时 `n = pos`；索引目录里有 `segments.txt` 时，其中列出的基因按该文件给出的实际长度和各无歧义段长度计算 `pos`，其余基因（以及没有该文件的旧索引）`pos = L − w + 1`。几何平均与尾概率都做 10 位舍入（`round10`，用库函数 `log10`），取所有前缀的最小值。`segments.txt` 每行三列（基因、实际长度、逗号分隔的段长度）；基因不在 promoter_lengths 里、重复、长度非正整数、各段加上其间的歧义碱基超过实际长度、实际长度超过 promoter_lengths 的长度，都报错。某个基因有某 motif 的 hit 而 `pos = 0` 时报错（hit 与 `segments.txt` 不属于同一个索引）。

记保留的基因集合为 `U`，`K = |U|`。

## 4. 每个 cluster 的超几何检验

`n` = cluster 基因数（去重后），`k = |U ∩ cluster|`。`k = 0` 时 `p = 1`。

`lf[i] = ln i!`，`lf[0] = 0`，从 1 到 N 用 Kahan 补偿求和累加 `ln i`（`y = ln i − c; t = s + y; c = (t − s) − y; s = t; lf[i] = s`）。

```
logpmf(x) = (lf[K] − lf[x] − lf[K−x]) + (lf[N−K] − lf[n−x] − lf[N−K−n+x]) − (lf[N] − lf[n] − lf[N−n])
```

按上式的括号和从左到右的次序计算。p = P(X >= k)：

- 若 `k×N > K×n`（高于期望，64 位整数比较）：`t = 1, s = 1`；对 `x = k` 递增到 `min(n,K) − 1`：`t = t × ((K−x)×(n−x)) / ((x+1)×(N−K−n+x+1))`，`s += t`，`t <= s×1e-18` 时停止。`p = min(1, exp(logpmf(k) + ln s))`。
- 否则：`lo = max(0, n+K−N)`。若 `k <= lo` 则 `p = 1`。否则 `t = 1, s = 1`；对 `x = k−1` 递减到 `lo + 1`：`t = t × (x×(N−K−n+x)) / ((K−x+1)×(n−x+1))`，`s += t`，同样的停止条件。`p = max(0, 1 − exp(logpmf(k−1) + ln s))`。

两个公式中分子、分母各自先在 double 中相乘，再按 `t × 分子 / 分母` 的次序计算。

## 5. 多重检验与输出

`M` = motif 数，`P = M(M−1)/2`，`C` = cluster 数。

- 每个 cluster 内部做 Benjamini–Hochberg，检验数为该 cluster 的全部 `P` 个 motif 对：按 p 降序，第 `r` 个（r 从 0）`adj = p × (P / (P − r))`（先算浮点商再乘），再与前一个取最小值。
- `Bonf = min(p × P, 1)`。
- `GlobalBonf = min(p × (C × P), 1)`。

结果文件首行（制表符分隔）：

```
Cluster	Motif 1	Motif 2	Number of genes in cluster with both motifs	Total number of genes with both motifs	Number of genes in cluster	Raw p-value	Adjusted p-value (BH)	Adjusted p-value (Bonf)	Adjusted p-value (Global Bonf)	Genes
```

之后按 cluster 名字节序分组，组内按 (motif1 名, motif2 名) 字节序。`motif1` 是下标较小者。每行：

```
cluster \t m1 \t m2 \t k \t K \t n \t p %.10e \t BH %.10e \t Bonf %.10e \t Global %.10e \t gene1;gene2;...;
```

基因按编号（即名字字节序）排列，每个后面跟一个 `;`；`k = 0` 时该列为空。输出与线程数无关。结果只在全部成功后才出现在最终文件名上。
