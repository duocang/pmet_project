#!/usr/bin/env python3
"""Invariants that have broken real runs: strand, chromosome names, split promoters."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


class ChromosomeNameTests(unittest.TestCase):
    def _check(self, chrom: str) -> int:
        tmp = Path(tempfile.mkdtemp())
        (tmp / "a.gff3").write_text(f"##gff-version 3\n{chrom}\tx\tgene\t1\t10\t.\t+\t.\tID=g\n")
        (tmp / "g.fa").write_text(">1 desc\nACGT\n")
        return subprocess.run(
            ["bash", "-c", f"source scripts/workflows/common.sh; check_chromosomes {tmp}/g.fa {tmp}/a.gff3"],
            cwd=REPO, capture_output=True).returncode

    def test_mismatch_is_rejected(self):
        self.assertNotEqual(self._check("Chr1"), 0)
        self.assertEqual(self._check("1"), 0)

    def test_order_and_a_few_missing_scaffolds_do_not_matter(self):
        tmp = Path(tempfile.mkdtemp())
        rows = "".join(f"{c}\tx\tgene\t1\t10\t.\t+\t.\tID=g{i}\n" for i, c in enumerate(["s9", "2", "1", "1"]))
        (tmp / "a.gff3").write_text("##gff-version 3\n" + rows)
        (tmp / "g.fa").write_text(">1 desc\nACGT\n>2\nACGT\n")
        done = subprocess.run(["bash", "-c", f"source scripts/workflows/common.sh; check_chromosomes {tmp}/g.fa {tmp}/a.gff3"],
                              cwd=REPO, capture_output=True)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_workflows_with_annotation_run_the_check(self):
        for name in ("promoter.sh", "elements.sh"):
            self.assertIn("\ncheck_chromosomes ", (REPO / "scripts" / "workflows" / name).read_text(), name)


class SplitPromoterTests(unittest.TestCase):
    def test_non_adjacent_fragments_keep_the_tss_side(self):
        bed = Path(tempfile.mkdtemp()) / "promoters.bed"
        rows = ["chr1 1000 1500 X 1 +", "chr1 1600 1900 Y 1 +", "chr1 1700 2000 X 1 +",
                "chr1 3000 3300 Z 1 -", "chr1 3500 3600 W 1 +", "chr1 3800 4000 Z 1 -"]
        bed.write_text("".join(r.replace(" ", "\t") + "\n" for r in rows))
        subprocess.run([sys.executable, str(REPO / "scripts/indexing/assess_integrity.py"), str(bed)],
                       check=True, capture_output=True)
        kept = [line.split("\t")[1:4] for line in bed.read_text().splitlines()]
        self.assertEqual(kept, [["1600", "1900", "Y"], ["1700", "2000", "X"],
                                ["3000", "3300", "Z"], ["3500", "3600", "W"]])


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
