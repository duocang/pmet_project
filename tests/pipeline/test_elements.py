#!/usr/bin/env python3
"""Element extraction: one sequence per gene, from that gene's own annotation."""

from __future__ import annotations

import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
GENOME = "".join(random.Random(1).choices("ACGT", k=9000))


def dna(start: int, end: int) -> str:
    """Plus-strand bases start..end, GFF3 coordinates."""
    return GENOME[start - 1:end]


def revcomp(seq: str) -> str:
    return seq[::-1].translate(str.maketrans("ACGT", "TGCA"))


def transcript(gene: str, name: str, strand: str, span, **features) -> list[str]:
    def row(kind, start, end, attrs):
        return f"1\tx\t{kind}\t{start}\t{end}\t.\t{strand}\t.\t{attrs}"
    rows = [row("mRNA", *span, f"ID=transcript:{name};Parent=gene:{gene}")]
    for kind, intervals in features.items():
        rows += [row(kind, s, e, f"Parent=transcript:{name}") for s, e in intervals]
    return rows


class ElementTests(unittest.TestCase):
    def build(self, rows: list[str], *options: str) -> dict[str, str]:
        tmp = Path(tempfile.mkdtemp())
        wrapped = "\n".join(GENOME[i:i + 60] for i in range(0, len(GENOME), 60))
        (tmp / "g.fa").write_text(f">1 a description\n{wrapped}\n")
        (tmp / "a.gff3").write_text("##gff-version 3\n" + "\n".join(rows) + "\n")
        done = subprocess.run(
            [sys.executable, str(REPO / "scripts/indexing/build_elements.py"), "--genome", str(tmp / "g.fa"),
             "--gff3", str(tmp / "a.gff3"), "--out-dir", str(tmp), *options], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        records = (tmp / "promoter.fa").read_text().split(">")[1:]
        found = dict(r.rstrip("\n").split("\n") for r in records)
        self.assertEqual((tmp / "universe.txt").read_text().split(), list(found))
        self.assertEqual(dict(l.split("\t") for l in (tmp / "promoter_lengths.txt").read_text().splitlines()),
                         {g: str(len(s)) for g, s in found.items()})
        return found

    def test_fragments_join_into_one_sequence_per_gene(self):
        rows = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1100), (1301, 1400)])
        self.assertEqual(self.build(rows, "--element", "exon"), {"A": dna(1001, 1100) + "N" + dna(1301, 1400)})

    def test_minus_strand_reads_in_transcript_order(self):
        rows = transcript("B", "B.1", "-", (1001, 1400), exon=[(1001, 1100), (1301, 1400)])
        self.assertEqual(self.build(rows, "--element", "exon"),
                         {"B": revcomp(dna(1301, 1400)) + "N" + revcomp(dna(1001, 1100))})

    def test_mrna_body_runs_from_first_to_last_cds_base(self):
        # A's 5' UTR holds an intron; B's 3' UTR lies inside A's coding region.
        rows = transcript("A", "A.1", "+", (1001, 2800), CDS=[(1401, 1600), (1701, 2500)],
                          five_prime_UTR=[(1001, 1100), (1301, 1400)], three_prime_UTR=[(2501, 2800)])
        rows += transcript("B", "B.1", "-", (2301, 4000), CDS=[(2701, 3800)],
                           five_prime_UTR=[(3801, 4000)], three_prime_UTR=[(2301, 2700)])
        self.assertEqual(self.build(rows, "--element", "mRNA"),
                         {"A": dna(1401, 2500), "B": revcomp(dna(2701, 3800))})

    def test_keep_utr_gives_the_whole_transcript(self):
        rows = transcript("A", "A.1", "+", (1001, 2800), CDS=[(1401, 2500)])
        self.assertEqual(self.build(rows, "--element", "mRNA", "--keep-utr"), {"A": dna(1001, 2800)})

    def test_longest_compares_summed_length_and_merged_takes_the_union(self):
        rows = transcript("A", "A.1", "+", (1001, 2000), exon=[(1001, 1300), (1701, 2000)])
        rows += transcript("A", "A.2", "+", (1001, 1500), exon=[(1001, 1500)])
        self.assertEqual(self.build(rows, "--element", "exon"), {"A": dna(1001, 1300) + "N" + dna(1701, 2000)})
        self.assertEqual(self.build(rows, "--element", "exon", "--strategy", "merged"),
                         {"A": dna(1001, 1500) + "N" + dna(1701, 2000)})

    def test_fragments_under_30_bp_are_dropped(self):
        rows = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1029), (1301, 1400)])
        rows += transcript("B", "B.1", "+", (3001, 3020), exon=[(3001, 3020)])
        self.assertEqual(self.build(rows, "--element", "exon"), {"A": dna(1301, 1400)})

    def test_feature_shared_by_two_transcripts(self):
        rows = transcript("A", "A.1", "+", (1001, 1400)) + transcript("B", "B.1", "+", (1001, 1400))
        rows.append("1\tx\texon\t1001\t1100\t.\t+\t.\tParent=transcript:A.1,transcript:B.1")
        self.assertEqual(self.build(rows, "--element", "exon"), {"A": dna(1001, 1100), "B": dna(1001, 1100)})


if __name__ == "__main__":
    unittest.main()
