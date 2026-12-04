#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Compute per-position information content (IC) for every motif in a combined
MEME file and write one row per motif (`<motif_name> <ic1> <ic2> ...`) to a
TSV output file.

Motifs are emitted in the order they appear in the source MEME file, which is
deterministic across machines (the previous directory-walking implementation
used `os.listdir` order, which is filesystem-dependent).
"""

import argparse
import math
import re
from pathlib import Path


def parse_args():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('memefile', type=Path,
                   help="Combined MEME file (multiple MOTIF blocks)")
    p.add_argument('outfile', type=Path,
                   help="TSV output, one motif per row")
    return p.parse_args()


def split_motifs(lines):
    """Yield (motif_name, motif_block_lines) for every MOTIF block in the file.

    The block returned is the full slice from the MOTIF header line up to (but
    not including) the next MOTIF header (or EOF), matching the slice that
    earlier tooling wrote.
    """
    motif_idx = [i for i, line in enumerate(lines) if line.startswith('MOTIF')]
    if not motif_idx:
        return
    boundaries = motif_idx + [len(lines)]
    for start, end in zip(boundaries[:-1], boundaries[1:]):
        header = lines[start]
        # Match the motif files written elsewhere: upper-case the entire MOTIF header
        # before extracting the id. Downstream pmet_pair joins fimohits ↔
        # IC.txt ↔ binomial_thresholds by motif id, and the pmet_index
        # path also feeds an uppercased meme — keep IC.txt's id column in the
        # same case so the join still works for mixed-case input MEMEs.
        name = header.upper().split()[1]
        yield name, lines[start:end]


def motif_length(block):
    """Parse `w=<int>` from the letter-probability matrix header inside the block."""
    for line in block:
        if 'letter-probability matrix' in line:
            m = re.search(r'w=\s*(\d+)', line)
            if m:
                return int(m.group(1))
    raise ValueError("letter-probability matrix line not found in motif block")


def extract_matrix(block, length):
    """Return the letter-probability matrix as `length` rows of 4 floats."""
    start = next(i for i, line in enumerate(block) if 'letter-probability matrix' in line) + 1
    # Whitespace split (not tab) — MEME matrices may be space-padded.
    rows = [[float(v) for v in line.split()[:4]] for line in block[start:start + length]]
    if len(rows) != length or any(len(row) != 4 for row in rows):
        raise ValueError(f"expected {length} matrix rows of 4 numbers")
    return rows


def calculate_ic(matrix):
    """Shannon information content per position; zero cells add nothing."""
    ic = []
    for row in matrix:
        entropy = 0.0       # not sum(): since Python 3.12 it rounds differently
        for x in row:
            if x != 0:
                entropy += x * math.log2(x)
        ic.append(2 + entropy)
    return ic


def main():
    args = parse_args()

    with args.memefile.open() as fh:
        lines = fh.readlines()

    rows, seen = [], set()
    for name, block in split_motifs(lines):
        try:
            ic = calculate_ic(extract_matrix(block, motif_length(block)))
        except ValueError as problem:
            raise SystemExit(f"error: motif {name}: {problem}")
        if '/' in name:
            raise SystemExit(f"error: motif name {name} contains '/': rename it")
        if name in seen:
            raise SystemExit(f"error: motif name {name} occurs twice (upper and lower case count as equal)")
        seen.add(name)
        rows.append(name + ' ' + ' '.join(str(v) for v in ic))

    args.outfile.write_text(''.join(row + '\n' for row in rows))


if __name__ == "__main__":
    main()
