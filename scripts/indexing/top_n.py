#!/usr/bin/env python3
"""Print how many promoters, elements or intervals a motif may keep.

    top_n.py <wanted> <universe.txt>

At most a fifth of them all. If a motif keeps nearly every one, so does every
other motif, and no pair can be enriched. Five thousand is about a fifth of a
plant genome's promoters.
"""

from __future__ import annotations

import sys
from pathlib import Path


def top_n(wanted: int, universe: Path) -> int:
    with universe.open() as handle:
        total = sum(1 for line in handle if line.strip())
    most = max(1, total // 5)
    if wanted > most:
        print(f"-n {wanted} lowered to {most}, a fifth of {total}", file=sys.stderr)
    return min(wanted, most)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    print(top_n(int(sys.argv[1]), Path(sys.argv[2])))
