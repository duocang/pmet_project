#!/usr/bin/env python3
"""Interval lengths and merging of element fragments."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

from interval_lengths import records  # noqa: E402
import collapse_element_fimohits as collapse  # noqa: E402


def write(text: str) -> Path:
    handle = tempfile.NamedTemporaryFile("w", delete=False, newline="")
    handle.write(text)
    handle.close()
    return Path(handle.name)


class RecordTests(unittest.TestCase):
    def test_first_record_wins_and_whitespace_is_ignored(self):
        source = write(">a desc\nACGT\nAC\n>b\r\nAC GT\r\n>a\nTTTTTTTTTT\n>c\n")
        self.assertEqual(list(records(source)), [("a", "ACGTAC"), ("b", "ACGT"), ("c", "")])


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
