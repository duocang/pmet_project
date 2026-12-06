# PMET indexing 实现规格

本文是 indexing（motif 扫描 + 每启动子打分 + top-N）的可实现规格。任何实现（Rust 引擎、Python 参考实现）都必须按本文产出逐字节一致的输出。统计模型依据公开方法：MEME motif 格式、FIMO（Grant, Bailey & Noble 2011, Bioinformatics 27:1017）、PMET 的 homotypic 打分。个别数值细节（缩放范围、常数、舍入）是与 MEME Suite 5.x 输出保持一致所需的兼容性事实。

## 1. 命令行

```
<indexer> [选项] <motif.meme> <sequences.fa> <promoter_lengths.txt>
  --bgfile F | --bfile F   0 阶背景文件（必需）
  --thresh F               单位点 p 值阈值，保留 p <= F，默认 1e-4
  --topk K                 每个启动子最多保留的非重叠 hit 数，默认 5，K >= 1
  --topn N                 每个 motif 保留的启动子数，默认 5000，N >= 1；与第 N 个并列的也保留
  --motif-pseudo F         伪计数，默认 0.1
  --oc DIR | --o DIR       输出目录，默认 fimo_out
  --text-output            写文本 fimohits/*.txt；默认写二进制 fimohits/*.bin
  --norc                   只扫正链
  --motif ID               只处理指定 motif，可重复
  --threads T              线程数；未给出时读环境变量 OMP_NUM_THREADS，再退回 CPU 核数
  --no-qvalue --text --skip-matched-sequence    接受并忽略
  --verbosity N            接受；N <= 1 时只打印警告和错误
  --version
```

未知选项、缺参数、非法数字一律报错退出（非零状态）。进度和警告写 stderr。

## 2. 输入

### 2.1 MEME 文本格式（DNA）

- `ALPHABET= ACGT` 或 `ALPHABET= ACGU`，可省略；其他字母表报错。也接受 MEME 5 的字母表定义块（`ALPHABET "DNA" DNA-LIKE` 起，到 `END ALPHABET` 止）：忽略 `#` 之后的注释和双引号里的名字，含 `=` 的行是歧义符号、不计入，其余行的首个符号以及 `~` 之后的符号是核心符号；核心符号必须恰好是 A C G T 或 A C G U，否则报错；缺 `END ALPHABET` 报错。字母表不影响扫描方式：RNA motif 也扫双链，除非给出 `--norc`。`--norc` 的二进制索引在文件头里标记为单链，pairing 据此每个位置只算一个位点；文本格式（`--text-output`）没有这个标记，pairing 按双链计算，所以单链索引不要用文本格式交给 pairing。
- 每个 motif：`MOTIF <id> [alt]` 行，之后某处是 `letter-probability matrix: alength= 4 w= W nsites= S E= x`，紧接 W 行、每行 4 个概率（A C G T，空白分隔）。`w=` 缺省时读到第一个非 4 数字行为止；`nsites=` 取整数部分（与 `meme fimo` 一致，33.5 按 33），缺省或结果 <= 0 时取 20。
- `log-odds matrix` 段、`URL` 行、文件头的 `Background letter frequencies` 段都忽略（背景只用 `--bgfile`）。
- 以下情况报错：没有任何 motif；某个 MOTIF 没有 letter-probability matrix；行数与 w 不符；概率为负、非数字或某行全零；两个 motif 的 id 大写后相同；id 含 `/`，或去掉开头的 `+` 后为空或以 `.` 开头（pairing 会跳过隐藏文件）；`w=` 行之后紧跟多余的矩阵行；没有 `w=` 的矩阵结束后、下一个 `MOTIF` 或 `log-odds matrix` 之前又出现 4 个数字的行（矩阵被空行或别的行打断）；`nsites=` 非有限值；缩放因子 `scale < 1`。

### 2.2 背景文件

忽略空行和 `#` 开头的行。每行 `<字母串> <频率>`，只用长度为 1 的行（A C G T 各一个，缺任一个报错）。四个频率之和为 0 时报错（否则底噪会把它变成均匀背景）。

处理顺序：

1. 互补对称化：`A = T = (A+T)/2`，`C = G = (C+G)/2`（`--norc` 时跳过）。
2. 加底噪并归一：`b_i = (f_i + 5e-7) / (Σf + 4×5e-7)`。
3. 若归一后四项之和不精确等于 1.0，再除以其和。

### 2.3 FASTA

记录名是 `>` 后第一个空白前的串。序列可多行，忽略行内空白。大小写等价，`U` 等同 `T`；其余 `ACGT` 之外的字符是歧义碱基，覆盖到它的窗口不打分。记录名重复时只使用第一条记录，其余忽略，并打印一次汇总警告（与 `scripts/indexing/interval_lengths.py` 的约定一致）。

### 2.4 promoter_lengths.txt

每行 `<name> <length>`（空白分隔），忽略空行。length 为正整数。名字重复报错。FASTA 中每条记录都必须在此文件中找到，否则报错。打分使用本文件给出的长度。列出长度小于实际序列长度时报错（命中来自整条序列，偏小的长度会低估位点数、虚高显著性）；大于时打印一次汇总警告。命中的 p 值下溢为 0（超宽 motif）时报错。

## 3. 每个 motif 的 PSSM 与 p 值表

设 motif 宽 w，行概率 `m[i][a]`，nsites = S，伪计数 c，背景 b。

1. 行归一：若 `|Σ_a m[i][a] − 1| > 1e-5`，整行除以其和。
2. 伪计数：`q[i][a] = (m[i][a]×S + c×b_a) / (S + c)`。
3. 对数几率：`x[i][a] = ln(q[i][a] / b_a) × 1.44269504`；若比值为 0（只在 c = 0 时可能），不取对数，直接令 `x[i][a] = 1e-300`：motif 从不出现的碱基得分约为 0，高于很少出现的碱基（负分）。这是兼容性行为，`c = 0` 且有 motif 含概率 0 时打印一次汇总警告。常数 `1.44269504` 是兼容性要求，不要换成精确的 1/ln2。
4. 整数缩放：`lo = min x`，`hi = max x`（全矩阵）；若 `hi == lo` 令 `lo = hi − 1`；`offset = floor(lo)`；`scale = floor(1000 / (hi − offset))`；`s[i][a] = nint((x[i][a] − offset) × scale)`，其中 `nint(v) = v >= 0 ? trunc(v+0.5) : trunc(v−0.5)`。
5. 分数分布（动态规划）：整数和的取值范围 `0..w×1000`。从 `pdf[0] = 1` 开始，对每个位置 i、按字母顺序 A,C,G,T、按旧分数 k 从小到大：`new[k + s[i][a]] += old[k] × b_a`（`old[k] == 0` 时跳过）。
6. 尾概率：`pv[max] = pdf[max]`，对 k 从 max−1 递减到 0：`pv[k] = min(1.0, pdf[k] + pv[k+1])`。
7. 反链：反向互补 PSSM `s_rc[i][a] = s[w−1−i][comp(a)]`。背景对称，所以与正链共用 offset、scale 和 pv 表。

## 4. 扫描

对每条序列的每个起点 p（0 基，`p + w <= len`）：若窗口含歧义碱基则跳过。正链整数分 `S+ = Σ_i s[i][seq[p+i]]`，反链 `S− = Σ_i s_rc[i][seq[p+i]]`。

对每条链：`pval = round10(pv[S])`，若 `pval <= thresh` 记录一个 hit：`start = p+1`，`stop = p+w`（两条链都满足 start <= stop），`strand = '+' / '-'`，`score = round10(S / scale + w × offset)`。

`round10(v)`：10 位有效数字舍入。`v == 0` 返回 0；否则 `e = ceil(9 − log10(|v|))`，`z` 取最接近 10^e 的双精度数（并列取偶；不能用平台的 `pow`，glibc 在 e=23 和 e=210 上给出的不是最接近值）；若 `e > 308`（`|v|` 约小于 1e-299，`z` 会溢出）返回 `v` 本身；否则返回 `sign(v) × rint(z×|v|) / z`（rint 为就近偶数舍入）。兼容性要求：舍入 hit 的 score 和 pval 时，`log10(|v|)` 必须按 `ln(|v|) / 2.30258509299405` 计算；第 5 节的统计量舍入直接用库函数 `log10`。

实现提示：可以先用整数分 cutoff（满足 `round10(pv[S]) <= thresh` 的最小 S；pv 单调不增）过滤，只对命中的位点做浮点运算。

## 5. 每个 (motif, 序列) 的打分

1. 排序：按 `(pval 升序, start 升序, strand '+' 在前)`。这是全序。
2. 去重叠：按序贪心，保留与所有已保留 hit 都不重叠的 hit（闭区间 `[start, stop]` 有公共坐标即重叠，与链无关），保留满 K 个即停。没有任何 hit 的序列不参与。
3. 位点总数：`n = 2 × (L − w + 1)`（`--norc` 时为 `L − w + 1`），L 取 promoter_lengths。
4. 对前缀长度 m = 1..保留数：`gm = round10(exp((Σ_{j<=m} ln pval_j) / m))`（累加顺序即排序顺序）；`P_m = round10(tail(m, n, gm))`。
5. 取最小的 `P_m`，并列时取最短前缀。该值为序列得分；只输出这个最佳前缀内的 hit。

这个得分是排序用的启发式量，不是校准的 p 值：第 m 个 hit 的 p 值大于 `gm`，对前缀取最小值也未校正（例：n = 2000，p = 1e-8 与 1e-4 两个 hit 得 `P_2` ≈ 2e-6，优于单个 1e-8 的 `P_1` ≈ 2e-5）。它沿用原版 PMET 的定义，改动会使结果与已发表的 PMET 不可比。

**已知偏差（未修）。** 第 3 步的 `n` 按整条序列的长度计算，覆盖歧义碱基的窗口也算在内，而这些窗口不打分（第 2.3 节）。元件流程用一个 `N` 连接同一基因的各个片段，k 个片段约多算 `(k − 1) × w` 个位点，短于 w 的片段多算更多；含组装缺口的启动子同理。`n` 偏大使得分偏大，所以方向是保守的：不产生假阳性，但外显子多、片段短的基因在 CDS、UTR、exon 元件里更难进入 top-N。例：w = 15、3 个 hit、几何平均 p = 1e-3，10 个 60 bp 外显子的 CDS 得分 0.118，按可扫位点应为 0.066。启动子多为连续序列，基本不受影响。

正确的 `n` 是各无歧义片段的 `Σ max(0, len_i − w + 1)`。pairing 用同一公式重新打分（[pairing-spec](pairing-spec.md)），而它只读 promoter_lengths，拿不到片段长度，所以只改 indexing 会让阈值和 pairing 的得分不一致。要改就得在索引里增加记录片段长度的文件，并同步两份规格、两个参考实现和 golden。

`tail(m, n, p)` 是 `X ~ Binomial(n, p)` 的 `P(X >= m)`，必须在极小值处保持相对精度，禁止直接用 `1 − CDF` 算小尾：

- `p >= 1` 返回 1；`p <= 0` 返回 0；`m > n` 返回 0。
- 记 `pmf(i) = exp(lnC(n,i) + i×ln p + (n−i)×log1p(−p))`，其中 `lnC(n,i) = Σ_{j=1}^{i} ln((n−i+j)/j)`，按 j 从 1 到 i 累加。
- 若 `m > n×p`（小尾）：`t = pmf(m)`，`sum = t`；对 i 从 m 到 n−1：`t = t × ((n−i)/(i+1)) × (p/(1−p))`，`sum += t`，当 `t <= sum × 1e-18` 时停止。返回 `min(sum, 1)`。
- 否则：`cdf = Σ_{i=0}^{m−1} pmf(i)`（i 从 0 递增），返回 `max(0, 1 − cdf)`。

## 6. Top-N 与输出

每个 motif 的序列按 `(得分升序, 序列名字节序升序)` 排序。阈值是第 N 条（不足 N 条则最后一条）的得分，得分不大于阈值的序列全部保留：与第 N 条得分并列的序列也在内，所以保留数可以超过 N。序列名只决定输出顺序，不决定去留（等长序列上相同的单个命中得分完全相同，按名字截断会偏向字节序靠前的基因）。

没有任何命中的 motif：不写 fimohits 文件，也不写阈值行，向 stderr 打印警告。

文件名 `fimohits/<ID>.txt|.bin`，`<ID>` 是 motif id 的 ASCII 大写形式并去掉开头的 `+`。文件内容里的 motif 名用原始 id。已有同名输出文件被覆盖，不追加。

文本格式：按序列的 top-N 顺序，每条序列内按第 5.1 节排序，每个 hit 一行：

```
<motif_id>\t<seq_name>\t<start>\t<stop>\t<strand>\t<score %.10e>\t<pval %.10e>\n
```

`binomial_thresholds.txt`：按 motif 在 MEME 文件中的顺序，每行 `<motif_id>\t<阈值 %.15e>\n`。

二进制格式（小端，无填充）：

```
header 24 字节: magic "PMETBN01", u32 num_hits, u32 name_pool_size, u32 motif_name_len, u32 flags
                (flags 的 bit 0：只扫了正链，即 --norc；其余位为 0，读到未知位时报错)
motif_name      motif_name_len 字节，无 NUL
name pool       各序列名以 NUL 结尾拼接，按 top-N 顺序
hits            num_hits 条 32 字节记录: u32 name_offset, u32 start, u32 stop, u8 strand, 3 字节 0, f64 score, f64 pval
```

输出必须与线程数无关。任何写入失败都要以非零状态退出。开始时先删除目录里已有的 `binomial_thresholds.txt`，它最后写出且一次到位（先写临时名再改名），因此带阈值文件的索引一定是完整的。
