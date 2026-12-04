#!/usr/bin/env python3
"""Invariants that have broken real runs: strand and chromosome names."""

from __future__ import annotations

import gzip
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


class ChromosomeNameTests(unittest.TestCase):
    """The annotation is given the FASTA's sequence names where they differ only in style."""

    def match(self, fasta: list[str], gff: list[str]) -> list[str] | None:
        """Chromosome of every row afterwards, or None if the files were rejected."""
        tmp = Path(tempfile.mkdtemp())
        rows = "".join(f"{c}\tx\tgene\t1\t10\t.\t+\t.\tID=g{i}\n" for i, c in enumerate(gff))
        (tmp / "a.gff3").write_text(f"##sequence-region   {gff[0]} 1 10\n" + rows)
        (tmp / "g.fa").write_text("".join(f">{c} desc\nACGT\n" for c in fasta))
        done = subprocess.run(
            ["bash", "-c", f"source scripts/workflows/common.sh; match_chromosomes {tmp}/g.fa {tmp}/a.gff3 {tmp}/new.gff3"],
            cwd=REPO, capture_output=True, text=True)
        if done.returncode:
            self.assertIn("chromosome name mismatch", done.stderr)
            return None
        path = Path(done.stdout.strip())
        lines = path.read_text().splitlines()
        self.assertEqual(lines[0].split()[1], lines[1].split("\t")[0])
        self.assertEqual(path.name == "a.gff3", [row.split("\t")[0] for row in lines[1:]] == gff)
        return [row.split("\t")[0] for row in lines[1:]]

    def test_same_names_are_left_alone(self):
        self.assertEqual(self.match(["1", "2"], ["2", "1"]), ["2", "1"])

    def test_names_differing_in_style(self):
        self.assertEqual(self.match(["1", "10", "Mt", "Pt"], ["Chr1", "Chr10", "ChrM", "ChrC"]), ["1", "10", "Mt", "Pt"])
        self.assertEqual(self.match(["Chr01", "Chr10"], ["1", "10"]), ["Chr01", "Chr10"])
        self.assertEqual(self.match(["chrX", "chrM"], ["X", "MT"]), ["chrX", "chrM"])

    def test_ambiguous_names_are_not_guessed(self):
        self.assertEqual(self.match(["1", "2", "3", "chr4", "Chr04"], ["1", "2", "3", "4"]), ["1", "2", "3", "4"])
        self.assertEqual(self.match(["1", "2"], ["1", "chr1", "2"]), ["1", "chr1", "2"])

    def test_different_names_are_rejected(self):
        self.assertIsNone(self.match(["1", "2"], ["NC_003070.9", "NC_003071.7"]))

    def test_a_few_missing_scaffolds_do_not_matter(self):
        self.assertEqual(self.match(["1", "2"], ["s9", "2", "1", "1"]), ["s9", "2", "1", "1"])

    def test_compressed_files_are_named_as_such(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "g.fa").write_bytes(gzip.compress(b">1\nACGT\n"))
        (tmp / "a.gff3").write_text("1\tx\tgene\t1\t10\t.\t+\t.\tID=g\n")
        done = subprocess.run(
            ["bash", "-c", f"source scripts/workflows/common.sh; match_chromosomes {tmp}/g.fa {tmp}/a.gff3 {tmp}/new.gff3"],
            cwd=REPO, capture_output=True, text=True)
        self.assertIn("g.fa is compressed", done.stderr)

    def test_workflows_with_annotation_match_the_names(self):
        for name in ("promoter.sh", "elements.sh"):
            self.assertIn("$(match_chromosomes ", (REPO / "scripts" / "workflows" / name).read_text(), name)


class StrandTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("bedtools"), "bedtools not installed")
    def test_bedtools_reverse_complements_minus_strand(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "g.fa").write_text(">1\nAAACGGGGGG\n")
        (tmp / "p.bed").write_text("1\t0\t4\tm\t1\t-\n")
        out = subprocess.run(["bedtools", "getfasta", "-s", "-fi", str(tmp / "g.fa"), "-bed", str(tmp / "p.bed")],
                             check=True, capture_output=True, text=True).stdout
        self.assertEqual(out.split()[1], "GTTT")


if __name__ == "__main__":
    unittest.main()
