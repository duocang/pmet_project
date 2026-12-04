#!/usr/bin/env python3
"""Take every k-th record of a FASTA (deterministic) plus matching lengths."""

import argparse
from pathlib import Path


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("fasta")
    p.add_argument("lengths")
    p.add_argument("outdir")
    p.add_argument("--count", type=int, default=600)
    a = p.parse_args()

    records, cur = [], None
    for line in Path(a.fasta).read_text().splitlines():
        if line.startswith(">"):
            cur = [line, []]
            records.append(cur)
        else:
            cur[1].append(line)
    step = max(1, len(records) // a.count)
    chosen = records[::step][: a.count]
    names = {r[0][1:].split()[0] for r in chosen}

    out = Path(a.outdir)
    out.mkdir(parents=True, exist_ok=True)
    (out / "promoters.fa").write_text("".join(f"{h}\n" + "\n".join(s) + "\n" for h, s in chosen))
    lengths = [ln for ln in Path(a.lengths).read_text().splitlines() if ln.split() and ln.split()[0] in names]
    (out / "promoter_lengths.txt").write_text("\n".join(lengths) + "\n")


if __name__ == "__main__":
    main()
