#!/usr/bin/env python3
"""Rewrite a GTF annotation as GFF3, to standard output.

    gtf_to_gff3.py <annotation.gtf>

GTF keeps the stop codon out of the CDS; GFF3 has it inside, so it is added.
UTR rows are left out (the readers derive UTRs from exons and CDS), and missing
gene and transcript rows are made from the rows below them.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ATTRIBUTE = re.compile(r'(\w+)\s+(?:"([^"]*)"|([^\s;]+))')


def convert(path: Path, out) -> None:
    spans: dict[tuple[str, str], list] = {}     # (kind, id): [chrom, start, end, strand, attributes]
    written: set[tuple[str, str]] = set()
    coding: dict[str, list] = {}                # transcript: [chrom, strand, [(start, end)]]
    out.write("##gff-version 3\n")
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            cols = line.rstrip("\r\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            attrs = {key: re.sub("[;=,&]", " ", quoted or bare) for key, quoted, bare in ATTRIBUTE.findall(cols[8])}
            gene, transcript, kind = attrs.get("gene_id"), attrs.get("transcript_id"), cols[2]
            if not gene:
                continue
            text = ";".join(f"{key}={value}" for key, value in attrs.items())
            start, end = sorted((int(cols[3]), int(cols[4])))
            for key, ident in (("gene", gene), ("transcript", transcript)):
                if not ident:
                    continue
                span = spans.setdefault((key, ident), [cols[0], start, end, cols[6], text, gene])
                if span[0] == cols[0]:
                    span[1], span[2] = min(span[1], start), max(span[2], end)
            if kind == "gene":
                written.add(("gene", gene))
                print(*cols[:8], f"ID=gene:{gene};{text}", sep="\t", file=out)
            elif transcript and kind == "transcript":
                written.add(("transcript", transcript))
                print(*cols[:8], f"ID=transcript:{transcript};Parent=gene:{gene}", sep="\t", file=out)
            elif transcript and kind == "exon":
                print(*cols[:8], f"Parent=transcript:{transcript}", sep="\t", file=out)
            elif transcript and kind in ("CDS", "stop_codon"):
                coding.setdefault(transcript, [cols[0], cols[6], []])[2].append((start, end))
    for (kind, ident), (chrom, start, end, strand, text, gene) in spans.items():
        if (kind, ident) not in written:
            extra = text if kind == "gene" else f"Parent=gene:{gene}"
            print(chrom, "gtf", kind, start, end, ".", strand, ".", f"ID={kind}:{ident};{extra}", sep="\t", file=out)
    for transcript, (chrom, strand, parts) in coding.items():
        joined: list[list[int]] = []
        for start, end in sorted(parts):
            if joined and start <= joined[-1][1] + 1:
                joined[-1][1] = max(joined[-1][1], end)
            else:
                joined.append([start, end])
        for start, end in joined:
            print(chrom, "gtf", "CDS", start, end, ".", strand, ".", f"Parent=transcript:{transcript}", sep="\t", file=out)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    convert(Path(sys.argv[1]), sys.stdout)
