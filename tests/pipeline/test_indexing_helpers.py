#!/usr/bin/env python3
"""GFF3 sorting and interval lengths."""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

from interval_lengths import lengths  # noqa: E402
from sort_gff3 import sort_gff3  # noqa: E402
from parse_utrs import build_cds_map, extend_promoters  # noqa: E402
import collapse_element_fimohits as collapse  # noqa: E402


def feature(chrom: str, start: int, kind: str, attrs: str) -> str:
    return "\t".join([chrom, "x", kind, str(start), "99", ".", "+", ".", attrs])


def write(text: str) -> Path:
    handle = tempfile.NamedTemporaryFile("w", delete=False, newline="")
    handle.write(text)
    handle.close()
    return Path(handle.name)


class SortTests(unittest.TestCase):
    def test_order_comments_and_fasta(self):
        source = write("\n".join([
            "##gff-version 3", "###",
            feature("chr2", 5, "gene", "ID=b"),
            feature("chr10", 7, "gene", "ID=p"),
            "# note",
            feature("chr10", 7, "mRNA", "Parent=p"),
            feature("chr10", 2, "gene", "ID=a"),
            "##FASTA", ">chr2", "ACGT", ""]))
        out = io.BytesIO()
        sort_gff3(source, out)
        self.assertEqual(out.getvalue().decode().splitlines(), [
            "##gff-version 3", "# note",
            feature("chr10", 2, "gene", "ID=a"),
            feature("chr10", 7, "gene", "ID=p"),      # parent stays first
            feature("chr10", 7, "mRNA", "Parent=p"),
            feature("chr2", 5, "gene", "ID=b")])      # chromosomes by code point

    def test_malformed_line_is_reported(self):
        with self.assertRaisesRegex(SystemExit, ":1: not a GFF3"):
            sort_gff3(write("chr1 only\n"), io.BytesIO())


class LengthTests(unittest.TestCase):
    def test_first_record_wins_and_whitespace_is_ignored(self):
        source = write(">a desc\nACGT\nAC\n>b\r\nAC GT\r\n>a\nTTTTTTTTTT\n>c\n")
        self.assertEqual(lengths(source), {"a": 6, "b": 4, "c": 0})


class UtrTests(unittest.TestCase):
    GFF = "\n".join("\t".join(["1", "x", kind, str(start), str(end), ".", "+", ".", attrs]) for kind, start, end, attrs in (
        ("gene", 101, 900, "ID=gene:outer"),
        ("mRNA", 101, 900, "ID=transcript:o.1;Parent=gene:outer"),
        ("gene", 201, 300, "ID=gene:nested"),
        ("mRNA", 201, 300, "ID=transcript:n.1;Parent=gene:nested"),
        ("CDS", 251, 300, "Parent=transcript:n.1"),
        ("CDS", 401, 500, "Parent=transcript:o.1")))

    def test_cds_follows_parent_not_file_order(self):
        found = build_cds_map(write(self.GFF + "\n"))
        self.assertEqual(found["outer"], (100, 900, 400, 500))
        self.assertEqual(found["nested"], (200, 300, 250, 300))

    def test_only_promoters_touching_the_tss_are_extended(self):
        beds = write("1\t0\t100\touter\t1\t+\n1\t0\t150\tnested\t1\t+\n")
        extend_promoters(beds, build_cds_map(write(self.GFF + "\n")))
        self.assertEqual(beds.read_text(), "1\t0\t400\touter\t1\t+\n1\t0\t150\tnested\t1\t+\n")


class CollapseTests(unittest.TestCase):
    def test_fragments_are_laid_end_to_end(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "fimohits").mkdir()
        (tmp / "promoter_lengths.txt").write_text("g\t100\n__g__2\t50\nh\t70\n")
        (tmp / "binomial_thresholds.txt").write_text("m\t0.5\n")
        collapse.write_motif_bin(tmp / "fimohits" / "m.bin", "m", [
            ("g", 5, 14, 0, 1.0, 0.01), ("__g__2", 5, 14, 0, 1.0, 0.02), ("h", 1, 9, 1, 1.0, 0.03)])
        self.assertEqual(collapse.main(["x", str(tmp), "5"]), 0)
        _, hits = collapse.read_motif_bin(tmp / "fimohits" / "m.bin")
        self.assertEqual([h[:3] for h in hits], [("g", 5, 14), ("g", 105, 114), ("h", 1, 9)])
        self.assertEqual((tmp / "promoter_lengths.txt").read_text(), "g\t150\nh\t70\n")


if __name__ == "__main__":
    unittest.main()
