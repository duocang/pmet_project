#!/usr/bin/env python3
"""Print the base frequencies of a FASTA file, both strands together.

    background.py <sequences.fa>

The motif scan takes them as its background model (pmet_index --bgfile).
"""

from __future__ import annotations

import sys
from pathlib import Path


def frequencies(fasta: Path) -> dict[str, float]:
    count = dict.fromkeys("ACGT", 0)
    with fasta.open("rb") as handle:
        for line in handle:
            if not line.startswith(b">"):
                line = line.upper().replace(b"U", b"T")
                for base in count:
                    count[base] += line.count(base.encode())
    pseudo = 0.05       # MEME's 0.1 over two strands, so that no base gets probability 0
    total = sum(count.values()) + pseudo
    at = (count["A"] + count["T"] + pseudo / 2) / total / 2
    gc = (count["C"] + count["G"] + pseudo / 2) / total / 2
    return {"A": at, "C": gc, "G": gc, "T": at}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    print("# order 0")
    for base, value in frequencies(Path(sys.argv[1])).items():
        print(f"{base} {value:.3e}")
