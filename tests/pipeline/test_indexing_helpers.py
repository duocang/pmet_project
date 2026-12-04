#!/usr/bin/env python3
"""Reading interval sequences."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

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


if __name__ == "__main__":
    unittest.main()
