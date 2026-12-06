#!/usr/bin/env python3
"""Cut every gene's promoter out of a genome.

    build_promoters.py --genome g.fa --gff3 a.gff3 --out-dir DIR --length 1000
                       [--gap 0] [--overlap NoOverlap] [--utr No]
                       [--id-key gene_id=] [--gene-features all]

A promoter starts at the TSS (the gene row's 5' end) and runs upstream until it
reaches --length, the end of the chromosome or, with NoOverlap, another gene. It
never resumes on the far side of that gene: a gene whose TSS lies inside or
within 20 bp of another gene has no promoter and is left out. --gap bases next
to the TSS are then dropped. With --utr Yes it also runs downstream through the
5' UTR to the first coding base or intron, again stopping at another gene.

Writes promoters.bed, promoters.fa, promoter_lengths.txt and universe.txt.
"""

from __future__ import annotations

import argparse
from bisect import bisect_left
from itertools import accumulate
from pathlib import Path
from typing import Iterator, NamedTuple, Optional

MIN_LENGTH = 20
COMPLEMENT = str.maketrans("ACGTURYKMBDHVacgturykmbdhv", "TGCAAYRMKVHDBtgcaayrmkvhdb")


class Gene(NamedTuple):
    """0-based, half-open. Without a name it only blocks other promoters."""
    name: Optional[str]
    start: int
    end: int
    strand: str
    utr_end: Optional[int]  # where the 5' UTR meets the CDS or the first intron


def declared_lengths(gff3: Path) -> dict[str, int]:
    with gff3.open(encoding="utf-8", errors="replace") as handle:
        regions = [line.split() for line in handle if line.startswith("##sequence-region")]
    return {r[1]: int(r[3]) for r in regions if len(r) == 4 and r[3].isdigit()}


def read_genes(gff3: Path, id_key: str, strict: bool = False) -> dict[str, list[Gene]]:
    """Every gene row, by chromosome. `strict` names only rows of type "gene"."""
    id_key += "" if "=" in id_key else "="

    def name_of(text: str, attrs: dict[str, str]) -> Optional[str]:
        name = next((p.strip()[len(id_key):] for p in text.split(";") if p.strip().startswith(id_key)), None)
        if (not name or len(name.split()) != 1) and "ID" in attrs:  # later steps split names at spaces
            name = attrs["ID"]
            name = name[5:] if name.startswith(("gene:", "gene-")) else name
        return name if name and len(name.split()) == 1 else None

    rows = []                           # (chrom, start, end, strand, type, attributes)
    gene_ids, parents, parts = set(), {}, []
    with gff3.open(encoding="utf-8", errors="replace") as handle:
        for number, line in enumerate(handle, 1):
            if line.startswith("##FASTA"):
                break
            cols = line.rstrip("\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            try:
                start, end = sorted((int(cols[3]), int(cols[4])))
            except ValueError:
                raise SystemExit(f"error: {gff3}:{number}: start and end must be numbers")
            start -= 1
            attrs = dict(part.strip().split("=", 1) for part in cols[8].split(";") if "=" in part)
            above = attrs["Parent"].split(",") if "Parent" in attrs else []
            if cols[2] in ("CDS", "exon") or cols[2].lower().endswith("utr"):
                parts.append((cols[0], start, end, cols[2] == "CDS", above))
                continue
            if "ID" in attrs:
                parents.setdefault(attrs["ID"], above)
            if cols[2].endswith("gene"):
                rows.append((cols[0], start, end, cols[6], cols[2], cols[8], attrs))
                gene_ids.add(attrs.get("ID"))
    # A gene row below another gene (some pseudogenes) is a transcript of it.
    rows = [row for row in rows if not gene_ids.intersection(row[6].get("Parent", "").split(","))]
    names = [name_of(row[5], row[6]) for row in rows]
    tops = {row[6]["ID"]: name for row, name in zip(rows, names) if "ID" in row[6]}
    # Overlapping rows with one name are one gene, on the strand of the first: a
    # row on the other strand would cover its namesake's TSS and take its promoter.
    merged: dict[tuple, int] = {}
    for i, row in enumerate(rows):
        key = (row[0], names[i] or i)
        first = rows[merged.setdefault(key, i)]
        if first is not row and row[1] < first[2] and first[1] < row[2]:
            rows[merged[key]] = (first[0], min(first[1], row[1]), max(first[2], row[2]), *first[3:])
            rows[i] = None

    def owners(ident: str, seen: set[str]) -> Iterator[str]:
        if ident in tops:
            yield tops[ident]
        elif ident not in seen:
            seen.add(ident)
            for up in parents.get(ident, []):
                yield from owners(up, seen)

    children: dict[tuple, list[tuple[int, int, bool]]] = {}
    for chrom, start, end, is_cds, above in parts:
        for name in {gene for up in above for gene in owners(up, set())}:
            children.setdefault((chrom, name), []).append((start, end, is_cds))

    def utr_end(chrom: str, start: int, end: int, strand: str, name: Optional[str]) -> Optional[int]:
        own = [c for c in children.get((chrom, name), ()) if c[0] < end and start < c[1]]
        cds, exons = [c for c in own if c[2]], [c for c in own if not c[2]]
        if not cds:
            return None
        # The exon nearest the TSS; the longest one if isoforms share its 5' end.
        if strand == "-":
            exon = max(exons, key=lambda c: (c[1], -c[0]), default=(start, end))
            return max(exon[0], max(c[1] for c in cds))
        exon = min(exons, key=lambda c: (c[0], -c[1]), default=(start, end))
        return min(exon[1], min(c[0] for c in cds))

    genes: dict[str, list[Gene]] = {}
    seen = set()
    for row, name in zip(rows, names):
        if not row:
            continue
        chrom, start, end, strand, kind = row[:5]
        utr = utr_end(chrom, start, end, strand, name)
        if name in seen or (strict and kind != "gene"):
            name = None
        seen.add(name)
        genes.setdefault(chrom, []).append(Gene(name, start, end, strand, utr))
    return genes


def past_end(gene: Gene, size: int) -> bool:
    """Whether the TSS lies beyond a sequence of `size` bases: another assembly."""
    return gene.start >= size if gene.strand == "+" else gene.end > size


def promoters(genes: list[Gene], size: int, length: int, gap: int = 0,
              overlap: bool = False, utr: bool = False) -> Iterator[tuple[Gene, int, int]]:
    """Yield (gene, start, end) for one chromosome of `size` bases."""
    for strand, sign, floor in (("+", 1, 0), ("-", -1, -size)):
        # The - strand is handled as a + strand with every coordinate negated.
        spans = sorted((g.start, g.end) if sign > 0 else (-g.end, -g.start) for g in genes)
        starts = [s for s, _ in spans]
        reach = list(accumulate((e for _, e in spans), max))  # furthest end so far
        for g in genes:
            tss = g.start if sign > 0 else -g.end
            if g.name is None or g.strand != strand or past_end(g, size):
                continue
            here = bisect_left(starts, tss)      # genes before `here` start upstream
            low, high = max(floor, tss - length), tss - gap
            if not overlap and here:
                low = max(low, reach[here - 1])
            if high - low < MIN_LENGTH:
                continue
            if utr and g.utr_end is not None:
                end = min(floor + size, sign * g.utr_end)
                if not overlap and here + 1 < len(starts):
                    end = min(end, starts[here + 1])
                high = max(high, end)
            yield (g, low, high) if sign > 0 else (g, -high, -low)


def read_fasta(path: Path) -> Iterator[tuple[str, bytearray]]:
    """One sequence at a time, as bytes: wheat chromosomes are over 800 Mb."""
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
                if not line.isascii():
                    raise SystemExit(f"error: {path}:{number + 1}: the sequence holds bytes that are not text")
                sequence += line.strip()
    if name is not None:
        yield name, sequence


def extract(genome: Path, gff3: Path, out: Path, length: int, gap: int = 0, overlap: bool = False,
            utr: bool = False, id_key: str = "gene_id=", strict: bool = False) -> int:
    """Write the four output files and return the number of promoters."""
    genes = read_genes(gff3, id_key, strict)
    declared = declared_lengths(gff3)
    total = sum(g.name is not None for rows in genes.values() for g in rows)
    kept = unstranded = beyond = 0
    with (out / "promoters.bed").open("w") as bed, (out / "promoters.fa").open("w") as fasta, \
            (out / "promoter_lengths.txt").open("w") as lengths, (out / "universe.txt").open("w") as universe:
        for chrom, sequence in read_fasta(genome):
            if declared.get(chrom, 0) > len(sequence):
                raise SystemExit(f"error: sequence {chrom} has {len(sequence)} bases, but {declared[chrom]} in the "
                                 "annotation: use a FASTA and a GFF3 of the same assembly")
            rows = genes.pop(chrom, [])
            unstranded += sum(g.name is not None and g.strand not in ("+", "-") for g in rows)
            beyond += sum(g.name is not None and g.strand in ("+", "-") and past_end(g, len(sequence)) for g in rows)
            found = promoters(rows, len(sequence), length, gap, overlap, utr)
            for gene, start, end in sorted(found, key=lambda item: (item[1], item[2], item[0].name)):
                piece = sequence[start:end].decode("ascii")
                if sum(piece.count(base) for base in "ACGTUacgtu") < MIN_LENGTH:
                    continue  # assembly gap: the scan skips every other letter
                if gene.strand == "-":
                    piece = piece.translate(COMPLEMENT)[::-1]
                bed.write(f"{chrom}\t{start}\t{end}\t{gene.name}\t1\t{gene.strand}\n")
                fasta.write(f">{gene.name}\n{piece}\n")
                lengths.write(f"{gene.name}\t{end - start}\n")
                universe.write(f"{gene.name}\n")
                kept += 1
            del sequence  # free it before the next one is read
    absent = sum(g.name is not None for rows in genes.values() for g in rows)
    print(f"        {total} genes, {kept} with a promoter")
    if absent:
        print(f"        {absent} gene(s) on sequences missing from the FASTA: {', '.join(sorted(genes)[:5])}")
    if unstranded:
        print(f"        {unstranded} gene(s) without a strand: they have no upstream side")
    if beyond:
        print(f"        {beyond} gene(s) with a TSS beyond the end of their sequence: is the annotation of this assembly?")
    if total - absent - kept - unstranded - beyond:
        print(f"        {total - absent - kept - unstranded - beyond} gene(s) without {MIN_LENGTH} free, known bases upstream"
              + ("" if overlap else "; AllowOverlap keeps most of them"))
    if not kept:
        raise SystemExit("error: no promoter found; check the gene id key, chromosome names and length")
    return kept


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--genome", type=Path, required=True)
    parser.add_argument("--gff3", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--length", type=int, required=True)
    parser.add_argument("--gap", type=int, default=0)
    parser.add_argument("--overlap", choices=("AllowOverlap", "NoOverlap"), default="NoOverlap")
    parser.add_argument("--utr", choices=("Yes", "No"), default="No")
    parser.add_argument("--id-key", default="gene_id=")
    parser.add_argument("--gene-features", choices=("all", "strict"), default="all")
    args = parser.parse_args()
    if args.gap < 0 or args.length - args.gap < MIN_LENGTH:
        parser.error(f"--length must exceed --gap by at least {MIN_LENGTH}")
    if args.gap and args.utr == "Yes":
        parser.error("--gap cannot be combined with --utr Yes")
    args.out_dir.mkdir(parents=True, exist_ok=True)
    extract(args.genome, args.gff3, args.out_dir, args.length, args.gap, args.overlap == "AllowOverlap",
            args.utr == "Yes", args.id_key, args.gene_features == "strict")


if __name__ == "__main__":
    main()
