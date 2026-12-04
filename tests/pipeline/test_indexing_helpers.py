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


if __name__ == "__main__":
    unittest.main()
