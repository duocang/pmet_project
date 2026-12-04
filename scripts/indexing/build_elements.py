#!/usr/bin/env python3
"""Extract one sequence per gene for a genomic element (mRNA, exon, CDS or UTR).

A gene's intervals are joined in transcript order with one N between them. The
scanner skips any window holding an N, so no motif hit spans a junction and each
gene is scored once, however many fragments it has.

Isoforms: "longest" keeps the isoform with the greatest total element length,
"merged" the union of all isoforms. A "longest" mRNA runs from the first to the
last CDS base, introns included; --keep-utr gives the whole transcript.

Writes promoter.fa, promoter_lengths.txt and universe.txt to --out-dir.
"""

from __future__ import annotations

import argparse
import sys
from collections import defaultdict
from pathlib import Path

MIN_LENGTH = 30  # shorter fragments are dropped
COMPLEMENT = str.maketrans("ACGTacgt", "TGCAtgca")

Interval = tuple[str, int, int, str]  # chromosome, 0-based start, end, strand


def read_gff3(path: Path, kinds: set[str]) -> tuple[dict, dict[str, str]]:
    """{kind: {transcript: [Interval]}} and {transcript: gene}."""
    found: dict = {kind: defaultdict(list) for kind in kinds}
    gene_of: dict[str, str] = {}
    with path.open() as handle:
        for line in handle:
            cols = line.rstrip("\r\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            attrs = dict(a.split("=", 1) for a in cols[8].split(";") if "=" in a)
            own, parents = attrs.get("ID", ""), attrs.get("Parent", "")
            if own.startswith("transcript:") and parents.startswith("gene:"):
                gene_of[own[11:]] = parents[5:]
            if cols[2] not in kinds:
                continue
            names = own if cols[2] == "mRNA" else parents
            for name in names.split(","):
                if name.startswith("transcript:"):
                    found[cols[2]][name[11:]].append((cols[0], int(cols[3]) - 1, int(cols[4]), cols[6]))
    return found, gene_of


def total(intervals: list[Interval]) -> int:
    return sum(end - start for _, start, end, _ in intervals)


def union(intervals: list[Interval]) -> list[Interval]:
    merged: list[Interval] = []
    for chrom, start, end, strand in sorted(intervals):
        if merged and merged[-1][0] == chrom and start <= merged[-1][2]:
            last = merged[-1]
            merged[-1] = (chrom, last[1], max(last[2], end), last[3])
        else:
            merged.append((chrom, start, end, strand))
    return merged


def gene_intervals(gff3: Path, element: str, strategy: str, keep_utr: bool) -> dict[str, list[Interval]]:
    coding_only = element == "mRNA" and strategy == "longest" and not keep_utr
    found, gene_of = read_gff3(gff3, {element, "CDS"} if coding_only else {element})
    isoforms: dict[str, list[str]] = defaultdict(list)
    for name in found[element]:
        isoforms[gene_of.get(name, name.split(".")[0])].append(name)

    chosen: dict[str, list[Interval]] = {}
    for gene, names in isoforms.items():
        if strategy == "merged":
            chosen[gene] = union([i for name in names for i in found[element][name]])
            continue
        best = min(names, key=lambda name: (-total(found[element][name]), name))
        chosen[gene] = sorted(found[element][best])
        if coding_only:
            cds = found["CDS"].get(best, [])
            chosen[gene] = [(cds[0][0], min(i[1] for i in cds), max(i[2] for i in cds), cds[0][3])] if cds else []
    return chosen


def read_fasta(path: Path) -> dict[str, str]:
    parts: dict[str, list[str]] = {}
    with path.open() as handle:
        for line in handle:
            if line.startswith(">"):
                current = parts.setdefault(line[1:].split()[0], [])
            else:
                current.append(line.strip())
    return {name: "".join(lines) for name, lines in parts.items()}


def sequence(genome: dict[str, str], intervals: list[Interval]) -> str:
    pieces = []
    for chrom, start, end, strand in intervals:
        piece = genome.get(chrom, "")[start:end]
        if len(piece) >= MIN_LENGTH:
            pieces.append(piece.translate(COMPLEMENT)[::-1] if strand == "-" else piece)
    if intervals and intervals[0][3] == "-":
        pieces.reverse()
    return "N".join(pieces)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--genome", type=Path, required=True)
    parser.add_argument("--gff3", type=Path, required=True)
    parser.add_argument("--element", required=True,
                        choices=("mRNA", "exon", "CDS", "three_prime_UTR", "five_prime_UTR"))
    parser.add_argument("--strategy", choices=("longest", "merged"), default="longest")
    parser.add_argument("--keep-utr", action="store_true")
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()

    chosen = gene_intervals(args.gff3, args.element, args.strategy, args.keep_utr)
    if not chosen:
        sys.exit(f"error: no {args.element} rows with 'transcript:' ids in {args.gff3}")
    genome = read_fasta(args.genome)
    found = {gene: seq for gene in sorted(chosen) if (seq := sequence(genome, chosen[gene]))}
    if not found:
        sys.exit(f"error: no {args.element} sequence of {MIN_LENGTH} bp or more")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / "promoter.fa").write_text("".join(f">{g}\n{s}\n" for g, s in found.items()))
    (args.out_dir / "promoter_lengths.txt").write_text("".join(f"{g}\t{len(s)}\n" for g, s in found.items()))
    (args.out_dir / "universe.txt").write_text("".join(f"{g}\n" for g in found))
    return 0


if __name__ == "__main__":
    sys.exit(main())
