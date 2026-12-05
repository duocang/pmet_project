# Run times

**[English](#en) · [中文](#cn)**

<a id="en"></a>

Measured on an Apple M1 Pro with 4 threads, TAIR10 and a gene list with 6 clusters, heatmaps included.

| Command | Motifs | Time |
| --- | --- | --- |
| `./pmet promoter` | 113 (Franco-Zorrilla) | 9 s |
| `./pmet promoter -m data/motifs/CIS-BP2.meme` | 783 | 29 s |
| `./pmet elements -g <genes>` | 113 | 8 s |

Scanning grows with the number of motifs, pairing with its square times the number of clusters.

---

<a id="cn"></a>

在 Apple M1 Pro 上用 4 个线程测得，输入为 TAIR10 和一份有 6 个 cluster 的基因列表，包含热图。

| 命令 | motif 数 | 时间 |
| --- | --- | --- |
| `./pmet promoter` | 113（Franco-Zorrilla） | 9 秒 |
| `./pmet promoter -m data/motifs/CIS-BP2.meme` | 783 | 29 秒 |
| `./pmet elements -g <genes>` | 113 | 8 秒 |

扫描时间随 motif 数增长，配对时间随 motif 数的平方乘以 cluster 数增长。
