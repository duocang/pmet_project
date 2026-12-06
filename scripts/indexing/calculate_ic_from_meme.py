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
import sys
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
    # A motif starts at a line whose first word is MOTIF, as pmet_index reads it.
    motif_idx = [i for i, line in enumerate(lines) if line.split()[:1] == ['MOTIF']]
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
        words = header.upper().split()
        if len(words) < 2:
            raise SystemExit(f"error: line {start + 1}: MOTIF line without an identifier")
        name = words[1]
        yield name, lines[start:end]


def motif_length(block):
    """Parse optional `w=<int>` from the letter-probability matrix header."""
    for line in block:
        if 'letter-probability matrix' in line:
            m = re.search(r'\bw\s*=\s*(\d+)', line)
            return int(m.group(1)) if m else None
    raise ValueError("letter-probability matrix line not found in motif block")


def _parse_prob_row(line):
    parts = line.split()
    if len(parts) != 4:
        return None
    try:
        return [float(v) for v in parts]
    except ValueError:
        return None


def extract_matrix(block, length):
    """Return the letter-probability matrix as rows of 4 floats."""
    start = next(i for i, line in enumerate(block) if 'letter-probability matrix' in line) + 1
    while start < len(block) and not block[start].strip():
        start += 1
    if length is not None:
        rows = []
        for line in block[start:start + length]:
            row = _parse_prob_row(line)
            if row is None:
                raise ValueError(f"expected {length} matrix rows of 4 numbers")
            rows.append(row)
        if len(rows) != length:
            raise ValueError(f"expected {length} matrix rows of 4 numbers")
        return rows
    rows = []
    for line in block[start:]:
        row = _parse_prob_row(line)
        if row is None:
            break
        rows.append(row)
    if not rows:
        raise ValueError("expected at least 1 matrix row of 4 numbers")
    for line in block[start + len(rows):]:
        if line.split()[:1] == ['log-odds']:      # another matrix starts: its rows are its own
            break
        if _parse_prob_row(line) is not None:
            raise ValueError("a row of 4 numbers after the end of a matrix without w=: "
                             "state w= or remove the line that interrupts the matrix")
    return rows


def as_probabilities(matrix):
    """Rows as the scan reads them (pmet_index): divided by their sum when that is not 1.

    Returns the rows and whether any was changed.
    """
    rows, changed = [], False
    for row in matrix:
        total = row[0] + row[1] + row[2] + row[3]
        if any(x < 0 or not math.isfinite(x) for x in row) or total <= 0:
            raise ValueError("matrix rows need non-negative numbers and a sum above 0")
        if abs(total - 1.0) > 1e-5:
            row = [x / total for x in row]
            changed = True
        rows.append(row)
    return rows, changed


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

    rows, seen, scaled = [], set(), []
    for name, block in split_motifs(lines):
        try:
            matrix, changed = as_probabilities(extract_matrix(block, motif_length(block)))
            ic = calculate_ic(matrix)
        except ValueError as problem:
            raise SystemExit(f"error: motif {name}: {problem}")
        if changed:
            scaled.append(name)
        if '/' in name:
            raise SystemExit(f"error: motif name {name} contains '/': rename it")
        if name in seen:
            raise SystemExit(f"error: motif name {name} occurs twice (upper and lower case count as equal)")
        seen.add(name)
        rows.append(name + ' ' + ' '.join(str(v) for v in ic))

    if not rows:
        raise SystemExit(f"error: {args.memefile}: no motifs found")
    if scaled:
        shown = ', '.join(scaled[:5]) + (' ...' if len(scaled) > 5 else '')
        print(f"{len(scaled)} motif(s) have rows that do not sum to 1 (counts or percentages?); "
              f"they are read as proportions: {shown}", file=sys.stderr)
    args.outfile.write_text(''.join(row + '\n' for row in rows))


if __name__ == "__main__":
    main()
