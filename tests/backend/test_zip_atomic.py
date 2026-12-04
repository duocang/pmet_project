#!/usr/bin/env python3
"""The API reports a task as completed as soon as <task_id>.zip exists,
so the archive must only appear under that name once it is complete.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from pmet_backend.config import config  # noqa: E402
from pmet_backend.services.storage import StorageService  # noqa: E402


class ZipAtomicTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="pmet_zip_test_")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.task_dir = self.root / "t1"
        self.task_dir.mkdir()
        (self.task_dir / "a.txt").write_text("a" * 1000)
        (self.task_dir / "b.txt").write_text("b" * 1000)
        patcher = patch.object(config, "RESULT_DIR", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.final = self.root / "t1.zip"

    def test_final_name_absent_while_writing(self):
        seen = []
        real_write = zipfile.ZipFile.write

        def spy(zf, *args, **kwargs):
            seen.append(self.final.exists())
            return real_write(zf, *args, **kwargs)

        with patch.object(zipfile.ZipFile, "write", spy):
            path = StorageService().zip_results(self.task_dir, "t1")

        self.assertEqual(seen, [False, False])
        self.assertEqual(path, self.final)
        with zipfile.ZipFile(path) as zf:
            self.assertIsNone(zf.testzip())
            self.assertEqual(sorted(zf.namelist()), ["a.txt", "b.txt"])

    def test_failure_leaves_nothing_behind(self):
        with patch.object(zipfile.ZipFile, "write", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                StorageService().zip_results(self.task_dir, "t1")
        self.assertEqual([p.name for p in self.root.iterdir()], ["t1"])


if __name__ == "__main__":
    unittest.main()
