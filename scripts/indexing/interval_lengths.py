#!/usr/bin/env python3
"""Write "<id>\\t<length>" for every sequence in a FASTA file.

    interval_lengths.py <input.fasta> <lengths.tsv>

The id is the header up to the first whitespace. Repeated ids keep the first
record.
"""

from __future__ import annotations

import sys
from pathlib import Path


def lengths(source: Path) -> dict[str, int]:
    found: dict[str, int] = {}
    current = None
    with source.open() as handle:
        for line in handle:
            if line.startswith(">"):
                words = line[1:].split()
                name = words[0] if words else ""
                current = None if name in found else name
                if current is not None:
                    found[current] = 0
            elif current is not None:
                found[current] += len("".join(line.split()))
    return found


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    table = lengths(Path(sys.argv[1]))
    if not table:
        print(f"error: no FASTA records in {sys.argv[1]}", file=sys.stderr)
        return 1
    empty = [name for name, size in table.items() if not size]
    if empty:
        print(f"error: no sequence for: {', '.join(empty[:5])}", file=sys.stderr)
        return 1
    with open(sys.argv[2], "w") as out:
        out.writelines(f"{name}\t{size}\n" for name, size in table.items())
    return 0


if __name__ == "__main__":
    sys.exit(main())
