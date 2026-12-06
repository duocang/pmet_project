#!/usr/bin/env python3
"""Copy the usable sequences of a FASTA file and list their lengths.

    interval_lengths.py <input.fasta> <usable.fasta> <lengths.tsv>

The id is the header up to the first whitespace. Repeated ids keep the first
record. Sequences with fewer than 20 known bases (A, C, G, T or U; the scan
skips every other letter) are left out: hardly any motif fits, so they would
only pad the background.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Iterator

MIN_KNOWN = 20


def records(source: Path) -> Iterator[tuple[str, str]]:
    seen: set[str] = set()
    name, parts = None, []
    with source.open(encoding="utf-8", errors="replace") as handle:
        for number, line in enumerate(handle):
            if number == 0:
                line = line.removeprefix("\ufeff")       # a byte order mark would hide the first record
            if line.startswith(">"):
                if name is not None:
                    yield name, "".join(parts)
                words = line[1:].split()
                if not words:       # it would have no line of its own in the universe
                    raise SystemExit(f"error: {source}:{number + 1}: record without a name")
                name, parts = words[0], []
                if name in seen:
                    name = None
                else:
                    seen.add(name)
            elif name is not None:
                parts.extend(line.split())
    if name is not None:
        yield name, "".join(parts)


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    kept, dropped = 0, []
    with open(sys.argv[2], "w") as fasta, open(sys.argv[3], "w") as lengths:
        for name, sequence in records(Path(sys.argv[1])):
            if not sequence.isascii():
                # pmet_index counts bytes: the length listed here would fall short of it.
                print(f"error: interval '{name}' has a character that is not ASCII", file=sys.stderr)
                return 1
            if sum(sequence.count(base) for base in "ACGTUacgtu") < MIN_KNOWN:
                dropped.append(name)
                continue
            fasta.write(f">{name}\n{sequence}\n")
            lengths.write(f"{name}\t{len(sequence)}\n")
            kept += 1
    if not kept:
        reason = f"no interval has {MIN_KNOWN} known bases" if dropped else f"no FASTA records in {sys.argv[1]}"
        print(f"error: {reason}", file=sys.stderr)
        return 1
    if dropped:
        more = " ..." if len(dropped) > 5 else ""
        print(f"{len(dropped)} interval(s) with fewer than {MIN_KNOWN} known bases left out: "
              f"{', '.join(dropped[:5])}{more}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
