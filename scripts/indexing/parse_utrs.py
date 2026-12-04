#!/usr/bin/env python3
"""Extend each promoter over the 5' UTR, up to the gene's first coding base.

    parse_utrs.py <promoters.bed> <annotation.gff3>

A CDS belongs to the gene reached by following its Parent chain, so nested and
overlapping genes cannot take each other's CDS. Only a promoter that reaches
the transcription start site is extended: one cut short by a neighbouring gene
is left alone rather than stretched across it. The BED6 file is rewritten in
place.
"""

import argparse


def attributes(field):
    return dict(part.split("=", 1) for part in field.strip().split(";") if "=" in part)


def build_cds_map(gff3_file):
    """gene name -> (gene_start, gene_end, first CDS start, last CDS end), 0-based."""
    genes, parents, coding = {}, {}, []
    with open(gff3_file) as handle:
        for line in handle:
            cols = line.rstrip("\r\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            feature, start, end = cols[2], int(cols[3]) - 1, int(cols[4])
            attrs = attributes(cols[8])
            up = attrs["Parent"].split(",") if "Parent" in attrs else []
            if feature == "CDS":
                coding.append((up, start, end))
                continue
            ident = attrs.get("ID")
            if ident is None:
                continue
            if feature.endswith("gene"):
                name = ident[5:] if ident.startswith("gene:") else ident
                genes[ident] = (name, start, end)
            parents[ident] = up

    def owners(ident, seen):
        if ident in genes:
            yield genes[ident]
        elif ident not in seen:
            seen.add(ident)
            for up in parents.get(ident, []):
                yield from owners(up, seen)

    cds_map = {}
    for up, start, end in coding:
        for ident in up:
            for name, gene_start, gene_end in owners(ident, set()):
                known = cds_map.get(name, (gene_start, gene_end, start, end))
                cds_map[name] = (gene_start, gene_end, min(known[2], start), max(known[3], end))
    return cds_map


def extend_promoters(prom_file, cds_map):
    rows = []
    extended = without_cds = 0
    with open(prom_file) as handle:
        for line in handle:
            cols = line.rstrip("\r\n").split("\t")
            if len(cols) >= 6 and cols[3] not in cds_map:
                without_cds += 1
            elif len(cols) >= 6:
                gene_start, gene_end, first, last = cds_map[cols[3]]
                start, end = int(cols[1]), int(cols[2])
                if cols[5] == "+" and end == gene_start and first > end:
                    cols[2], extended = str(first), extended + 1
                elif cols[5] == "-" and start == gene_end and last < start:
                    cols[1], extended = str(last), extended + 1
            if line.strip():
                rows.append("\t".join(cols) + "\n")
    with open(prom_file, "w") as handle:
        handle.writelines(rows)
    print(f"        Extended {extended} promoter(s) to include the 5' UTR")
    if without_cds:
        print(f"        {without_cds} gene(s) without CDS (ncRNA etc.) unchanged")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("promfile", help="promoter BED6, modified in place")
    parser.add_argument("gff3file", help="GFF3 annotation")
    args = parser.parse_args()
    extend_promoters(args.promfile, build_cds_map(args.gff3file))


if __name__ == "__main__":
    main()
