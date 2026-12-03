#!/usr/bin/env python3
"""Sort a GFF3 by chromosome and start position.

    sort_gff3.py <input.gff3> > sorted.gff3

Lines with the same chromosome and start keep their original order, so a
parent listed before its children stays there. Comment and pragma lines come
first in their original order; separator lines made only of "#", blank lines
and everything from "##FASTA" on are dropped.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import BinaryIO


def _start(line: bytes) -> int:
    return int(line.split(b"\t", 4)[3])


def sort_gff3(source: Path, out: BinaryIO) -> None:
    # Grouped by chromosome so only one chromosome's sort keys exist at a time.
    chromosomes: dict[bytes, list[bytes]] = {}
    # Bytes in and out: no decoding cost and no assumptions about attributes.
    with source.open("rb") as handle:
        for number, line in enumerate(handle, 1):
            line = line.rstrip(b"\n")
            if line == b"##FASTA":
                break
            if line.startswith(b"#"):
                if line.strip(b"#"):
                    out.write(line + b"\n")
                continue
            if not line.strip():
                continue
            fields = line.split(b"\t", 4)
            if len(fields) < 5 or not fields[3].isdigit():
                raise SystemExit(f"error: {source}:{number}: not a GFF3 feature line")
            chromosomes.setdefault(fields[0], []).append(line)
    for chromosome in sorted(chromosomes):
        lines = chromosomes.pop(chromosome)
        lines.sort(key=_start)  # stable
        for line in lines:
            out.write(line + b"\n")


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    sort_gff3(Path(sys.argv[1]), sys.stdout.buffer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
