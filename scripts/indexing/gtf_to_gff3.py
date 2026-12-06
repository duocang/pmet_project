#!/usr/bin/env python3
"""Rewrite a GTF annotation as GFF3, to standard output.

    gtf_to_gff3.py <annotation.gtf>

GTF keeps the stop codon out of the CDS; GFF3 has it inside, so it is added.
UTR rows are left out (the readers derive UTRs from exons and CDS), and missing
gene and transcript rows are made from the rows below them. A gene with copies in
several places gets a row for each, not one row spanning everything between them.

A transcript id may stand for several alignments (RefSeq). Rows on another sequence,
an exon_number seen before, or a second transcript row start a new copy: it gets its own gene row, which
limits the promoters of its neighbours, and nothing else, as only the first place
of a name is indexed. Two copies on one sequence without exon_number look like one
transcript with a long intron and stay together.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ATTRIBUTE = re.compile(r'(\w+)\s+(?:"([^"]*)"|([^\s;]+))')


def convert(path: Path, out) -> None:
    spans: dict[tuple, list] = {}    # (gene, transcript, chrom, copy): [start, end, strand, attributes]
    copy_of: dict[str, list] = {}    # transcript: [chrom, exon numbers seen, copy, transcript row seen]
    written: set[tuple[str, str]] = set()
    coding: dict[str, list] = {}                # transcript: [chrom, strand, [(start, end)]]
    out.write("##gff-version 3\n")
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            cols = line.rstrip("\r\n").split("\t")
            if line.startswith("#") or len(cols) < 9:
                continue
            attrs = {key: re.sub("[;=,&]", " ", quoted or bare) for key, quoted, bare in ATTRIBUTE.findall(cols[8])}
            for key in ("gene_id", "transcript_id"):    # names are split at spaces later on
                if key in attrs:
                    attrs[key] = "_".join(attrs[key].split())
            gene, transcript, kind = attrs.get("gene_id"), attrs.get("transcript_id"), cols[2]
            if not gene:
                continue
            text = ";".join(f"{key}={value}" for key, value in attrs.items())
            start, end = sorted((int(cols[3]), int(cols[4])))
            copy = 0
            if transcript:
                number = attrs.get("exon_number") if kind == "exon" else None
                state = copy_of.setdefault(transcript, [cols[0], set(), 0, False])
                # A second transcript row is a second alignment too: it has no exon_number.
                if state[0] != cols[0] or number in state[1] or (kind == "transcript" and state[3]):
                    state[:] = [cols[0], set(), state[2] + 1, False]
                if number:
                    state[1].add(number)
                state[3] = state[3] or kind == "transcript"
                copy = state[2]
            # A gene row without a transcript must not widen the rows made here.
            if transcript or kind != "gene":
                span = spans.setdefault((gene, transcript or "", cols[0], copy), [start, end, cols[6], text])
                span[0], span[1] = min(span[0], start), max(span[1], end)
            if copy:
                continue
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

    def row(kind: str, chrom: str, start: int, end: int, strand: str, attributes: str) -> None:
        print(chrom, "gtf", kind, start, end, ".", strand, ".", attributes, sep="\t", file=out)

    copies: dict[tuple[str, str, str], list] = {}   # (gene, chrom, strand): its transcripts
    done = set()
    for (gene, transcript, chrom, _), (start, end, strand, text) in spans.items():
        copies.setdefault((gene, chrom, strand), []).append((start, end, text))
        if transcript and transcript not in done and ("transcript", transcript) not in written:
            done.add(transcript)
            row("transcript", chrom, start, end, strand, f"ID=transcript:{transcript};Parent=gene:{gene}")
    for (gene, chrom, strand), parts in copies.items():
        if ("gene", gene) in written:
            continue
        merged: list[list] = []
        for start, end, text in sorted(parts):
            if merged and start <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], end)
            else:
                merged.append([start, end, text])
        # The readers name the first row of a gene, so start at its 5' end.
        for start, end, text in merged[::-1] if strand == "-" else merged:
            row("gene", chrom, start, end, strand, f"ID=gene:{gene};{text}")
    for transcript, (chrom, strand, parts) in coding.items():
        joined: list[list[int]] = []
        for start, end in sorted(parts):
            if joined and start <= joined[-1][1] + 1:
                joined[-1][1] = max(joined[-1][1], end)
            else:
                joined.append([start, end])
        for start, end in joined:
            print(chrom, "gtf", "CDS", start, end, ".", strand, ".", f"Parent=transcript:{transcript}", sep="\t", file=out)
    repeated = sorted(transcript for transcript, state in copy_of.items() if state[2])
    if repeated:
        print(f"        {len(repeated)} transcript(s) annotated in more than one place, only the first is used: "
              + ", ".join(repeated[:5]), file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    convert(Path(sys.argv[1]), sys.stdout)
