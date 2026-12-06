# Promoter extraction

**[English](#en) · [汉文](#cn)**

How `promoter.sh` decides which bases are a gene's promoter. The code is [`scripts/indexing/build_promoters.py`](../../scripts/indexing/build_promoters.py); every case below has a test in [`tests/pipeline/test_promoters.py`](../../tests/pipeline/test_promoters.py).

<a id="en"></a>

## The rule

The TSS is the 5' end of the gene row: its start on the `+` strand, its end on the `−` strand. The promoter begins there and runs upstream until it meets the first of:

1. `-p` bases (default 1000),
2. the end of the chromosome,
3. another gene (`-v NoOverlap`, the default).

It never resumes on the far side of that gene. Fewer than 20 bases, not counting `N` and other ambiguous letters, is no promoter, and the gene is left out of the universe; genes of yours that are missing are listed in `genes_not_found.txt`.

| Neighbour | `NoOverlap` promoter |
|---|---|
| none within the window | full window |
| inside the window, any strand | stops at the neighbour |
| several | stops at the nearest |
| covers the TSS, or contains the whole gene | none |
| starts inside the target gene | unaffected |
| head to head | both genes get the whole space between them |

`AllowOverlap` ignores neighbours.

**What counts as a gene.** Every GFF3 row whose type ends in `gene` (`gene`, `ncRNA_gene`, `pseudogene`, `transposable_element_gene`) stops its neighbours' promoters. `-F strict` indexes only rows of type `gene`, but the others still act as neighbours. A gene row whose `Parent` is another gene is treated as part of that gene. Isoforms share one promoter, taken from the gene row and so from the most upstream TSS.

**Gap (`-G`).** The bases next to the TSS are removed from the window, so `-p 1000 -G 100` gives 900 bases. A gene inside the gap still ends the promoter.

**5' UTR (`-u Yes`, the default).** The promoter also runs downstream through the first exon. It stops at the first coding base of any isoform, the first intron or another gene, whichever comes first. If isoforms share the TSS, the longest first exon counts.

**Gene names.** `-i` names the GFF3 attribute (`gene_id=` for Ensembl, `locus_tag=` for NCBI). Rows without it, or with a value containing spaces, use `ID`, minus a `gene:` or `gene-` prefix. Overlapping rows with the same name are one gene; otherwise the first row is indexed.

**Sequences.** `−` strand promoters are reverse-complemented. Names that differ only in style (`chr1`, `Chr01`, `1`; `ChrM`, `MT`; `ChrC`, `Pt`) are matched automatically. Genes on sequences missing from the FASTA, or with a TSS past the end of their sequence, are reported and skipped; if most of the annotation is missing, or it describes a longer sequence than the FASTA holds (another assembly), the run stops. Circular sequences are treated as linear.

<a id="cn"></a>

## 规则

TSS 是 gene 行的 5' 端：`+` 链取 start，`−` 链取 end。启动子从 TSS 向上游延伸，遇到以下任一情况就停：

1. 达到 `-p` 指定的长度（默认 1000）；
2. 到达染色体末端；
3. 碰到另一个基因（`-v NoOverlap`，默认）。

停下后不会越过那个基因继续取。不足 20 bp（不计 `N` 和其他歧义碱基）视为没有启动子，该基因不进入 universe；你的基因列表里缺失的基因会写入 `genes_not_found.txt`。

| 邻近基因的位置 | `NoOverlap` 下的启动子 |
|---|---|
| 窗口内没有 | 完整窗口 |
| 在窗口内，不论哪条链 | 到邻近基因为止 |
| 窗口内有多个 | 到最近的一个为止 |
| 盖住 TSS，或包含整个基因 | 没有 |
| 起点在目标基因内部 | 不受影响 |
| 头对头 | 两个基因都取中间的整段区域 |

`AllowOverlap` 不考虑邻近基因。

**哪些算基因。** GFF3 中类型以 `gene` 结尾的行（`gene`、`ncRNA_gene`、`pseudogene`、`transposable_element_gene`）都会截断邻居的启动子。`-F strict` 只索引 `gene` 类型，但其他类型仍算邻居。`Parent` 指向另一个基因的 gene 行视为那个基因的一部分。同一基因的转录本共用一个启动子，取自 gene 行，也就是最上游的 TSS。

**间隔（`-G`）。** 从窗口中去掉紧邻 TSS 的碱基，所以 `-p 1000 -G 100` 得到 900 bp。位于间隔内的基因同样会截断启动子。

**5' UTR（`-u Yes`，默认）。** 启动子还会沿第一个外显子向下游延伸，遇到任一转录本的第一个编码碱基、第一个内含子或别的基因就停。多个转录本共用 TSS 时，取最长的第一个外显子。

**基因名。** `-i` 指定 GFF3 属性（Ensembl 用 `gene_id=`，NCBI 用 `locus_tag=`）。没有该属性或值里有空格的行用 `ID`，并去掉 `gene:` 或 `gene-` 前缀。同名且重叠的行算同一个基因，不重叠时只索引第一行。

**序列。** `−` 链启动子取反向互补。只是写法不同的名字（`chr1`、`Chr01`、`1`；`ChrM`、`MT`；`ChrC`、`Pt`）会自动对应。所在序列不在 FASTA 中、或 TSS 超出序列末端的基因会报告并跳过；如果大部分注释都对不上，或注释声明的序列比 FASTA 里的长（基因组版本不同），流程会停止。环状序列按线性处理。
