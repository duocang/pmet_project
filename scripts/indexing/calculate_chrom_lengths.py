#!/usr/bin/env python3
"""Write "<chrom>\\t<length>" for every chromosome.

    calculate_chrom_lengths.py --genome <fasta> [--gff3 <gff3>] --out <tsv>

Lengths come from the GFF3 ##sequence-region directives when there are any,
otherwise from the FASTA index (built with samtools if absent).
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path
from typing import Optional


def parse_sequence_regions(gff3: Path) -> list[tuple[str, int]]:
    """Return [(chrom, end), ...] from `##sequence-region` directives."""
    out: list[tuple[str, int]] = []
    with gff3.open() as fh:
        for line in fh:
            if not line.startswith("##sequence-region"):
                continue
            parts = line.split()
            if len(parts) < 4:
                continue
            chrom = parts[1]
            try:
                end = int(parts[3])
            except ValueError:
                continue
            out.append((chrom, end))
    return out


def parse_fai(fai: Path) -> list[tuple[str, int]]:
    out: list[tuple[str, int]] = []
    with fai.open() as fh:
        for line in fh:
            cols = line.rstrip("\n").split("\t")
            if len(cols) < 2:
                continue
            try:
                end = int(cols[1])
            except ValueError:
                continue
            out.append((cols[0], end))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Emit chromosome lengths (chrom<TAB>length)."
    )
    parser.add_argument("--gff3", type=Path, default=None,
                        help="If set and contains ##sequence-region "
                             "directives, parse them.")
    parser.add_argument("--genome", type=Path, required=True,
                        help="FASTA used for the .fai fallback.")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    if not args.genome.is_file():
        print(f"error: not a file: {args.genome}", file=sys.stderr)
        return 2

    rows: list[tuple[str, int]] = []

    if args.gff3 is not None and args.gff3.is_file():
        rows = parse_sequence_regions(args.gff3)

    if not rows:
        # Fall back to .fai (build it via `samtools faidx` if absent).
        fai = args.genome.with_suffix(args.genome.suffix + ".fai")
        if not fai.is_file():
            try:
                subprocess.run(
                    ["samtools", "faidx", str(args.genome)],
                    check=True,
                )
            except subprocess.CalledProcessError as e:
                print(f"error: samtools faidx failed: {e}", file=sys.stderr)
                return 1
        if not fai.is_file():
            print(f"error: no .fai produced at {fai}", file=sys.stderr)
            return 1
        rows = parse_fai(fai)

    if not rows:
        print("error: could not derive any chromosome lengths",
              file=sys.stderr)
        return 1

    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w") as fh:
        for chrom, end in rows:
            fh.write(f"{chrom}\t{end}\n")

    print(f"wrote {len(rows)} chromosome lengths to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
