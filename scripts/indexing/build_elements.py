#!/usr/bin/env python3
"""Extract one sequence per gene for a genomic element (mRNA, exon, CDS or UTR).

A gene's intervals are joined in transcript order with one N between them. The
scanner skips any window holding an N, so no motif hit spans a junction and each
gene is scored once, however many fragments it has.

Only transcripts with a CDS count; --non-coding also takes the exons of others.

Isoforms: "longest" keeps the isoform with the greatest total element length,
"merged" the union of all isoforms. A "longest" mRNA runs from the first to the
last CDS base, introns included; --keep-utr gives the whole transcript. A
transcript without UTR rows gets its UTRs from its exons and CDS.

Writes promoter.fa, promoter_lengths.txt and universe.txt to --out-dir.
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Callable, Iterable, Iterator

MIN_LENGTH = 30  # genes with fewer known bases are dropped
COMPLEMENT = str.maketrans("ACGTURYKMBDHVacgturykmbdhv", "TGCAAYRMKVHDBtgcaayrmkvhdb")

Interval = tuple[str, int, int, str]  # chromosome, 0-based start, end, strand


def read_gff3(path: Path, kinds: set[str], id_key: str) -> tuple[dict, dict[str, int], Callable[[str], str]]:
    """{kind: {transcript: {Interval}}}, declared chromosome lengths, and a
    function naming the gene of a transcript."""
    id_key += "" if "=" in id_key else "="
    found: dict = {kind: defaultdict(set) for kind in kinds}
    parent_of: dict[str, str] = {}
    names: dict[str, str] = {}
    declared: dict[str, int] = {}
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            if line.startswith("##sequence-region"):
                words = line.split()
                if len(words) == 4 and words[3].isdigit():
                    declared[words[1]] = int(words[3])
            cols = line.rstrip("\r\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            if re.match(r'\s*\w+ "', cols[8]):
                sys.exit(f"error: {path} is GTF: convert it with gtf_to_gff3.py")
            fields = [part.strip() for part in cols[8].split(";")]
            attrs = dict(part.split("=", 1) for part in fields if "=" in part)
            own, parents = attrs.get("ID", ""), attrs.get("Parent", "")
            if own and parents:
                parent_of.setdefault(own, parents.split(",")[0])
            if own and (cols[2].endswith("gene") or not parents):  # some files without gene rows have geneID
                name = next((part[len(id_key):] for part in fields if part.startswith(id_key)), attrs.get("geneID", ""))
                if len(name.split()) == 1:  # later steps split names at spaces
                    names[own] = name
            kind = "mRNA" if cols[2] == "transcript" else cols[2]
            if kind in kinds:
                start, end = sorted((int(cols[3]), int(cols[4])))
                for transcript in (own if kind == "mRNA" else parents).split(","):
                    if transcript:
                        found[kind][transcript].add((cols[0], start - 1, end, cols[6]))

    def gene_of(transcript: str) -> str:
        top, seen = transcript, set()
        while top in parent_of and top not in seen:
            seen.add(top)
            top = parent_of[top]
        if top in names:
            return names[top]
        plain = re.sub(r"^(gene|transcript|rna)[:-]", "", top)
        return plain.split(".")[0] if top == transcript else plain

    return found, declared, gene_of


def total(intervals: Iterable[Interval]) -> int:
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


def add_utrs(found: dict, element: str) -> None:
    """Give coding transcripts that lack `element` rows the exon parts outside the CDS."""
    for transcript, cds in found["CDS"].items():
        if transcript in found[element]:
            continue
        first, last = min(i[1] for i in cds), max(i[2] for i in cds)
        upstream = (element == "five_prime_UTR") == (next(iter(cds))[3] != "-")
        parts = {(c, s, min(e, first), strand) if upstream else (c, max(s, last), e, strand)
                 for c, s, e, strand in found["exon"].get(transcript, ())}
        parts = {part for part in parts if part[1] < part[2]}
        if parts:
            found[element][transcript] = parts


def gene_intervals(found: dict, gene_of: Callable[[str], str], element: str, strategy: str,
                   body_only: bool, non_coding: bool) -> dict[str, list[Interval]]:
    isoforms: dict[str, list[str]] = defaultdict(list)
    for transcript in found[element]:
        if non_coding or transcript in found["CDS"]:
            isoforms[gene_of(transcript)].append(transcript)

    chosen: dict[str, list[Interval]] = {}
    for gene, transcripts in isoforms.items():
        if strategy == "merged":
            chosen[gene] = union([i for t in transcripts for i in found[element][t]])
            continue
        best = min(transcripts, key=lambda t: (-total(found[element][t]), t))
        chosen[gene] = sorted(found[element][best])
        if body_only:
            cds = sorted(found["CDS"][best])
            chosen[gene] = [(cds[0][0], cds[0][1], max(i[2] for i in cds), cds[0][3])]
    return chosen, sorted(repeated)


def read_fasta(path: Path) -> Iterator[tuple[str, bytearray]]:
    """One sequence at a time, as bytes: some chromosomes are over 800 Mb."""
    name, sequence = None, bytearray()
    with path.open("rb") as handle:
        for number, line in enumerate(handle):
            if number == 0:
                line = line.removeprefix(b"\xef\xbb\xbf")       # a byte order mark would hide the first record
            if line.startswith(b">"):
                if name is not None:
                    yield name, sequence
                name, sequence = (line[1:].split() or [b""])[0].decode("utf-8", "replace"), bytearray()
            else:
                sequence += line.strip()
    if name is not None:
        yield name, sequence


def known(piece: str) -> int:
    return len(piece) - piece.upper().count("N")


def sequences(genome: Path, chosen: dict[str, list[Interval]], declared: dict[str, int]) -> dict[str, str]:
    """The joined sequence of each gene that has one, by gene name."""
    wanted = defaultdict(list)
    for gene, intervals in chosen.items():
        for position, (chrom, start, end, strand) in enumerate(intervals):
            wanted[chrom].append((gene, position, start, end, strand))

    pieces: dict[str, dict[int, str]] = defaultdict(dict)
    for chrom, bases in read_fasta(genome):
        if declared.get(chrom, 0) > len(bases):
            sys.exit(f"error: sequence {chrom} has {len(bases)} bases, but {declared[chrom]} in the annotation: "
                     "use a FASTA and a GFF3 of the same assembly")
        for gene, position, start, end, strand in wanted.pop(chrom, ()):  # a repeated record is ignored
            piece = bases[start:end].decode("ascii")
            if end <= len(bases) and known(piece):
                pieces[gene][position] = piece.translate(COMPLEMENT)[::-1] if strand == "-" else piece

    return {gene: "N".join(pieces[gene][p] for p in sorted(pieces[gene], reverse=chosen[gene][0][3] == "-"))
            for gene in sorted(pieces) if sum(map(known, pieces[gene].values())) >= MIN_LENGTH}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--genome", type=Path, required=True)
    parser.add_argument("--gff3", type=Path, required=True)
    parser.add_argument("--element", required=True,
                        choices=("mRNA", "exon", "CDS", "three_prime_UTR", "five_prime_UTR"))
    parser.add_argument("--strategy", choices=("longest", "merged"), default="longest")
    parser.add_argument("--keep-utr", action="store_true")
    parser.add_argument("--non-coding", action="store_true", help="exon only: also use transcripts without a CDS")
    parser.add_argument("--id-key", default="gene_id=", help="gene row attribute holding the gene name")
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()

    if args.non_coding and args.element != "exon":
        parser.error("--non-coding needs --element exon")
    body_only = args.element == "mRNA" and args.strategy == "longest" and not args.keep_utr
    utr = args.element.endswith("UTR")
    kinds = {args.element, "CDS"} | ({"exon"} if utr else set())
    features, declared, gene_of = read_gff3(args.gff3, kinds, args.id_key)
    if utr:
        add_utrs(features, args.element)
    if not features[args.element]:
        sys.exit(f"error: no {args.element} in {args.gff3}")
    chosen = gene_intervals(features, gene_of, args.element, args.strategy, body_only, args.non_coding)
    if not chosen:
        sys.exit(f"error: no transcript in {args.gff3} has both {args.element} and CDS rows")
    found = sequences(args.genome, chosen, declared)
    if not found:
        sys.exit(f"error: no {args.element} sequence of {MIN_LENGTH} bp or more")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    (args.out_dir / "promoter.fa").write_text("".join(f">{g}\n{s}\n" for g, s in found.items()))
    (args.out_dir / "promoter_lengths.txt").write_text("".join(f"{g}\t{len(s)}\n" for g, s in found.items()))
    (args.out_dir / "universe.txt").write_text("".join(f"{g}\n" for g in found))
    return 0


if __name__ == "__main__":
    sys.exit(main())
