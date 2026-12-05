# Removed options: MinHash prefilter and Poisson scoring

**[English](#en) · [中文](#cn)**

<a id="en"></a>

Both were optional and off by default. They were removed in December 2026 because neither improved an analysis. Results of default runs did not change.

## MinHash prefilter

**What it did.** Pairing tests every pair of motifs. MinHash gave each motif a small fingerprint of its genes ([Broder 1997](https://www.cs.princeton.edu/courses/archive/spring13/cos598C/broder97resemblance.pdf)), used it to estimate how many genes two motifs share, and skipped pairs below a threshold.

**Why it is gone.** It hardly saved time and lost significant pairs. Arabidopsis CIS-BP2 index (1652 motifs), `salt_top300.txt`, 8 threads, one run each, whole command:

| Threshold | Time | Significant pairs lost |
| ---: | ---: | ---: |
| off | 17.7 s | 0 of 19566 |
| 300 | 18.0 s | 21 (0.1%) |
| 600 | 19.8 s | 615 (3.1%) |
| 900 | 15.4 s | 3407 (17.4%) |

An earlier test with the C++ engine agreed: saving 15% of the time cost about 20% of the significant pairs. The reason is the index: each motif keeps its 5000 best promoters out of about 26500, so two unrelated motifs already share about 940 genes. Significant pairs are not far above that, and a threshold that skips many pairs also skips them.

## Poisson scoring

**What it did.** While indexing, PMET asks how surprising the hits of a motif in one promoter are, and answers with the binomial distribution. `promoter -P` used the Poisson distribution instead, an approximation that is good when there are many possible sites and each rarely matches ([Le Cam's bound](https://arxiv.org/pdf/1306.4158)).

**Why it is gone.** The exact binomial value is just as easy to compute, so the approximation had no advantage. Arabidopsis promoters, Franco-Zorrilla motifs, the earlier 6-cluster version of `pep1_response.txt`:

| | Binomial | Poisson |
| --- | ---: | ---: |
| significant pairs | 77 | 82, including those 77 |

Promoter score thresholds differed by less than 1%. The 5 extra pairs come from the approximation; they are not a sign of higher sensitivity. Older versions of `promoter -P` stopped with an error, so no earlier command line result depends on it.

The code is in the git history before this page was added.

---

<a id="cn"></a>

# 已删除的选项：MinHash 粗筛和泊松打分

两者都是可选功能，默认关闭。2026 年 12 月删除，因为都不能改善分析。默认运行的结果没有变化。

## MinHash 粗筛

**作用。** 配对阶段要检验每一对 motif。MinHash 给每个 motif 的基因集合做一个小指纹（[Broder 1997](https://www.cs.princeton.edu/courses/archive/spring13/cos598C/broder97resemblance.pdf)），用它估计两个 motif 共有多少基因，低于门槛的就跳过。

**删除原因。** 几乎不省时间，却会漏掉显著的 motif 对。拟南芥 CIS-BP2 索引（1652 个 motif）、`salt_top300.txt`、8 线程、每档运行一次、整条命令的耗时：

| 门槛 | 耗时 | 漏掉的显著 motif 对 |
| ---: | ---: | ---: |
| 关闭 | 17.7 秒 | 0 / 19566 |
| 300 | 18.0 秒 | 21（0.1%） |
| 600 | 19.8 秒 | 615（3.1%） |
| 900 | 15.4 秒 | 3407（17.4%） |

更早用 C++ 引擎测试的结论相同：省 15% 的时间，就要漏掉约 20% 的显著对。原因在索引：每个 motif 从约 26500 个启动子中保留最好的 5000 个，所以两个无关的 motif 本来就共有约 940 个基因。显著的 motif 对比这个数高得不多，能跳过大量 motif 对的门槛也会跳过它们。

## 泊松打分

**作用。** 建索引时，PMET 要判断一个启动子里某个 motif 的命中有多意外，用的是二项分布。`promoter -P` 改用泊松分布，这是一种近似，在可能的位点很多、每个位点很少命中时比较准（[Le Cam 误差界](https://arxiv.org/pdf/1306.4158)）。

**删除原因。** 精确的二项值同样容易计算，近似没有优势。拟南芥启动子、Franco-Zorrilla motif、`pep1_response.txt` 早先的 6 cluster 版本：

| | 二项 | 泊松 |
| --- | ---: | ---: |
| 显著 motif 对 | 77 | 82，包含那 77 对 |

启动子打分阈值相差不到 1%。多出的 5 对来自近似，不代表更灵敏。旧版的 `promoter -P` 一运行就报错，所以以前的命令行结果都不依赖它。

代码可在 git 历史中找到，位于加入本页之前的版本。
