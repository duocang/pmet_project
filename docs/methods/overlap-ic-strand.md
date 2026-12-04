# Strand-aware IC filtering for partial motif overlaps

Status: resolved. Pairing now retains the strand of text and PMETBN01 binary
hits, and selects the appropriate PWM information-content (IC) end for each hit.

## Problem

FIMO stores `start < stop` on both strands. Before this fix, pairing discarded
the per-hit strand and selected the PWM 5′/3′ IC end from genomic coordinate order
alone. That is correct for `+` hits and reversed for `-` hits.

The bug affected partially overlapping hits when the motif IC profile was
asymmetric. It could flip the high-IC overlap rejection decision, change the
per-promoter binomial rescore, and therefore change the promoter set used by the
pair-level hypergeometric test. Containment and non-overlap cases were not
affected.

## Current rule

| Shared bases are at | `+` hit | `-` hit |
|---|---|---|
| Genomic-low end | PWM 5′ (`getForwardICScore`) | PWM 3′ (`getReverseICScore`) |
| Genomic-high end | PWM 3′ (`getReverseICScore`) | PWM 5′ (`getForwardICScore`) |

The two motifs are evaluated independently because their strands may differ.
Coordinates remain ascending; strand orientation is represented by the hit
record rather than by reversing coordinates.

A palindromic word scores identically on both strands, so the two hits tie.
Indexing keeps the `+` hit, and its strand is what pairing evaluates. Without a
fixed rule the survivor depended on the platform's `qsort`, and the same input
gave different results on macOS and Linux.

Implementation:

- `core/pairing/src/motif.hpp`: `motifInstance` stores one `char` strand.
- `core/pairing/src/motif.cpp`: text and binary loaders validate and retain
  ASCII `+`/`-`.
- `core/pairing/src/motifComparison.cpp`: partial-overlap IC selection uses each
  instance's strand.

Regression coverage:

- `core/pairing/tests/test_motif_instances_overlap.cpp`: asymmetric reverse-hit
  decisions at genomic-low and genomic-high ends.
- `core/pairing/tests/test_input_loading.cpp`: text and binary strand retention.
- `core/indexing/tests/test_utils.cpp`: tied hits put `+` first.

Run:

```bash
make test-pairing
```

## Interpretation

PMET does not require two motifs to physically overlap. It finds both motifs in
the same promoter, then rejects high-IC overlaps that may be alternative motif
explanations of the same site. Non-overlapping hits and overlaps below the IC
threshold can remain pair-qualified.

The corrected manuscript validation output is under
`analyses/benchmarks/results/recovery/pmet_bio/` relative to the
workspace root; the pre-fix output is retained under
`analyses/benchmarks/results/recovery/archive/pmet_bio_pre_fix/`.

---

## 中文摘要

该问题已修复。旧实现丢弃 hit 的 strand，仅按基因组坐标选择 motif 的 5′/3′
IC 端，因此反链部分重叠会取错 PWM 一端。当前文本与 PMETBN01 二进制读取器都
保留并校验 `+/-`；`motifInstancesOverlap()` 按“重叠位于基因组高/低端 + 每条
hit 的 strand”分别选择 IC。坐标仍保持升序。

PMET 要求两个 motif 出现在同一 promoter，但不要求它们物理重叠。高 IC 的
重叠 hit 会被视为可能解释同一位点而剔除；非重叠或低 IC 重叠仍可保留。回归
测试覆盖正反链不对称 IC 与 text/binary strand 读取。

回文序列在正反链上打分完全相同。索引阶段固定保留 `+` 链的 hit，配对按它的链方向判断；否则保留哪一条取决于平台的 `qsort`，同样的输入在 macOS 和 Linux 上结果会不同。
