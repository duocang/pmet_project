#!/usr/bin/env python3
"""Compare two homotypic output directories, or raw hits against MEME's fimo.

  compare.py index  A B [--rtol 0]       fimohits/*.txt + binomial_thresholds.txt
  compare.py raw    RAWDIR FIMO.tsv      reference --dump-raw vs `fimo --text`

`index` with --rtol 0 demands identical bytes. With a tolerance it matches rows
by (motif, gene, start, stop, strand) and reports membership differences.
"""

import argparse
import math
import sys
from pathlib import Path


def load_index(d):
    d = Path(d)
    thresholds = {}
    for line in (d / "binomial_thresholds.txt").read_text().splitlines():
        m, v = line.split("\t")
        thresholds[m] = float(v)
    hits = {}
    for f in sorted((d / "fimohits").glob("*.txt")):
        rows = {}
        for line in f.read_text().splitlines():
            m, gene, start, stop, strand, score, pval = line.split("\t")[:7]
            rows[(gene, int(start), int(stop), strand)] = (float(score), float(pval))
        hits[f.name] = rows
    return thresholds, hits


def compare_exact(a, b):
    a, b = Path(a), Path(b)
    names = lambda d: sorted(p.name for p in (d / "fimohits").iterdir())
    problems = []
    if names(a) != names(b):
        problems.append(f"file sets differ: {len(names(a))} vs {len(names(b))}")
    for n in sorted(set(names(a)) & set(names(b))):
        if (a / "fimohits" / n).read_bytes() != (b / "fimohits" / n).read_bytes():
            problems.append(f"fimohits/{n} differs")
    if (a / "binomial_thresholds.txt").read_bytes() != (b / "binomial_thresholds.txt").read_bytes():
        problems.append("binomial_thresholds.txt differs")
    for line in problems[:15]:
        print(line)
    print(f"exact: {len(names(a))} files, {len(problems)} difference(s)")
    return not problems


def compare_close(a, b, rtol):
    ta, ha = load_index(a)
    tb, hb = load_index(b)
    only_a = only_b = common = bad_value = 0
    for name in sorted(set(ha) | set(hb)):
        x, y = ha.get(name, {}), hb.get(name, {})
        only_a += len(x.keys() - y.keys())
        only_b += len(y.keys() - x.keys())
        for key in x.keys() & y.keys():
            common += 1
            if not all(math.isclose(u, v, rel_tol=rtol, abs_tol=1e-300) for u, v in zip(x[key], y[key])):
                bad_value += 1
    worst = max((abs(ta[m] - tb[m]) / max(abs(ta[m]), abs(tb[m]), 1e-300) for m in ta.keys() & tb.keys()), default=0)
    print(f"motifs: {len(ha)} vs {len(hb)}; thresholds: {len(ta)} vs {len(tb)}, worst relative gap {worst:.3g}")
    print(f"hit rows: common {common}, only in A {only_a}, only in B {only_b}, value mismatch {bad_value}")
    total = common + only_a + only_b
    print(f"membership agreement: {common / total if total else 1:.6f}")
    return not (only_a or only_b or bad_value) and ha.keys() == hb.keys()


def compare_raw(rawdir, fimo_tsv):
    ref = {}
    for f in Path(rawdir).glob("*.tsv"):
        for line in f.read_text().splitlines():
            gene, start, stop, strand, score, pval = line.split("\t")
            ref[(f.stem, gene, int(start), int(stop), strand)] = (float(score), float(pval))
    n = extra = bad_score = bad_p = 0
    with open(fimo_tsv) as fh:
        header = fh.readline().rstrip("\n").split("\t")
        col = {name: i for i, name in enumerate(header)}
        for line in fh:
            if not line.strip() or line.startswith("#"):
                continue
            f = line.rstrip("\n").split("\t")
            key = (f[col["motif_id"]].upper(), f[col["sequence_name"]], int(f[col["start"]]), int(f[col["stop"]]),
                   f[col["strand"]])
            got = ref.pop(key, None)
            n += 1
            if got is None:
                extra += 1
                continue
            # fimo prints the score with %g and the p-value with %.3g.
            if f"{got[0]:g}" != f[col["score"]]:
                bad_score += 1
            if f"{got[1]:.3g}" != f[col["p-value"]]:
                bad_p += 1
    print(f"meme fimo hits: {n}; missing from reference: {extra}; only in reference: {len(ref)}")
    print(f"printed-precision mismatches: score {bad_score}, p-value {bad_p}")
    for key in list(ref)[:5]:
        print("  only reference:", key, ref[key])
    return not (extra or ref or bad_score or bad_p)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("mode", choices=["index", "raw"])
    p.add_argument("a")
    p.add_argument("b")
    p.add_argument("--rtol", type=float, default=0.0)
    a = p.parse_args()
    if a.mode == "raw":
        ok = compare_raw(a.a, a.b)
    elif a.rtol:
        ok = compare_close(a.a, a.b, a.rtol)
    else:
        ok = compare_exact(a.a, a.b)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
