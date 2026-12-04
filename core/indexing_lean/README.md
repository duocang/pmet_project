# pmet_index_c — 精简版 C indexing

motif 扫描、每启动子打分和 top-N 在一个小程序里完成，行为由 [indexing-spec](../../docs/methods/indexing-spec.md) 定义，不包含 vendored MEME/FIMO 源码，只依赖 libc、libm、pthread。

与 `core/indexing`（vendored FIMO 融合版）输出逐字节一致，命令行兼容流水线所用参数，可直接替换：

```bash
make build
python3 scripts/indexing/run_homotypic.py ... --bin-index build/pmet_index_c
```

性能来自三点：每个起点按 4-mer 查表，正反链打包在一次 64 位加法里；先用整数分数 cutoff 过滤，浮点运算只发生在命中上；以 motif 为单位用 pthread 并行。

来源说明：实现者在编写前读过本仓库的 vendored FIMO 源码。需要与 MEME Suite 代码无关的版本时，使用独立按规格实现的 `core/indexing_rs`。
