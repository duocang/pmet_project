# 引擎裁判与 golden 回归

判断正确性的依据是 [indexing-spec](../../docs/methods/indexing-spec.md) 和 [pairing-spec](../../docs/methods/pairing-spec.md)，不是某个现有实现。

| 文件 | 作用 |
|---|---|
| `ref_indexing.py`、`ref_pairing.py` | 按规格写的朴素参考实现（仅标准库），golden 只从它们生成 |
| `pmetindex_cpp/` | 修正版 C++ 打分器，输入是 MEME 自带 `fimo` 的文本输出 |
| `meme_oracle.sh` | `meme fimo` + 上面的 C++，产出独立于本仓库扫描代码的标准答案 |
| `check.py <indexer>` | 任一 indexer 对照 golden（1 与 4 线程）；`--full` 加跑全部 demo 启动子（工作树里已删除，从 git 历史读取） |
| `check_pairing.py <pairing>` | 任一 pairing 对照 golden |
| `inputs/`、`subset.py` | 检查用的启动子样本（600 和 1500 条）及背景；样本由 `subset.py` 从完整 demo 启动子抽取 |
| `compare.py` | 两个索引目录逐字节或按容差比较；参考扫描结果对 `meme fimo` |
| `golden/` | 边界用例的完整期望输出，大用例只存 SHA-256 |

```bash
make test-oracle                      # C、C++ 引擎
make test-oracle-rust CARGO=/path/to/cargo
python3 tests/oracle/check.py build/pmet_index_c --full
FIMO=/path/to/meme/bin/fimo bash tests/oracle/meme_oracle.sh motifs.meme seqs.fa lengths.txt bg.txt outdir
```

`meme fimo --text` 只打印 3 位有效数字的 p 值，所以与它的比较需要容差（`compare.py index A B --rtol 0.05`），其余差异应只出现在并列和阈值边界上。扫描阶段本身可以精确核对：`ref_indexing.py --dump-raw` 配合 `compare.py raw`。

golden 值变化即行为变化。确认是有意修改后，先改规格和参考实现，再运行 `check.py --update-from-reference`（`--full` 约 9 分钟）和 `check_pairing.py --update-from-reference`。边界用例的期望目录用 `ref_indexing.py` 按 `check.py` 里的参数重新生成。
