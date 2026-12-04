#!/usr/bin/env python3
"""Reading interval sequences and their base frequencies."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

from background import frequencies  # noqa: E402
from interval_lengths import records  # noqa: E402


def write(text: str) -> Path:
    handle = tempfile.NamedTemporaryFile("w", delete=False, newline="")
    handle.write(text)
    handle.close()
    return Path(handle.name)


class RecordTests(unittest.TestCase):
    def test_first_record_wins_and_whitespace_is_ignored(self):
        source = write(">a desc\nACGT\nAC\n>b\r\nAC GT\r\n>a\nTTTTTTTTTT\n>c\n")
        self.assertEqual(list(records(source)), [("a", "ACGTAC"), ("b", "ACGT"), ("c", "")])


class BackgroundTests(unittest.TestCase):
    def test_both_strands_as_fasta_get_markov_counts_them(self):
        source = write(">a ACGT\nAAAAAcgNN\n>b\nTTC\n")
        self.assertEqual([f"{v:.3e}" for v in frequencies(source).values()],
                         ["3.495e-01", "1.505e-01", "1.505e-01", "3.495e-01"])


if __name__ == "__main__":
    unittest.main()
