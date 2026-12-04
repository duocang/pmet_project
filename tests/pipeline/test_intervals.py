#!/usr/bin/env python3
"""intervals.sh on a small synthetic set of peaks."""

from __future__ import annotations

import json
import random
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MOTIFS = "data/demos/intervals/indexing/motif.meme"
NAMES = [f"chr1:{i * 1000}-{i * 1000 + 300}(+)" for i in range(200)]


def workflow(script: str, *args: object) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", f"scripts/workflows/{script}", *map(str, args)],
                          cwd=REPO, capture_output=True, text=True)


def rows(table: Path) -> list[list[str]]:
    return [line.split("\t") for line in table.read_text().splitlines()[1:]]


@unittest.skipUnless((REPO / "build" / "pmet_index").exists() and shutil.which("fasta-get-markov"),
                     "needs 'make build' and the MEME suite")
class IntervalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.tmp)
        rng = random.Random(1)
        cls.fasta = cls.tmp / "peaks.fa"
        cls.fasta.write_text("".join(f">{n}\n{''.join(rng.choices('ACGT', k=300))}\n" for n in NAMES))
        cls.list = cls.tmp / "peaks.txt"
        cls.list.write_text("".join(f"{n}\n" for n in NAMES[:40]))
        cls.index, cls.out = cls.tmp / "index", cls.tmp / "pairing"
        cls.run_ = workflow("intervals.sh", "-s", cls.fasta, "-m", MOTIFS, "-g", cls.list,
                            "-o", cls.index, "-x", cls.out)
        if cls.run_.returncode:
            raise AssertionError(cls.run_.stdout + cls.run_.stderr)

    def test_a_one_column_list_is_one_cluster(self):
        found = {(r[0], r[5]) for r in rows(self.out / "motif_output.txt")}
        self.assertEqual(found, {("genes", "40")})

    def test_the_index_keeps_interval_names_so_pair_can_reuse_it(self):
        self.assertEqual((self.index / "universe.txt").read_text().splitlines(), NAMES)
        again = self.tmp / "again"
        done = workflow("pair.sh", "-d", self.index, "-g", self.list, "-o", again)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(rows(again / "motif_output.txt"), rows(self.out / "motif_output.txt"))

    def test_a_motif_keeps_at_most_a_fifth_of_the_intervals(self):
        kept = json.loads((self.out / "run.json").read_text())["parameters"]["interval_num"]
        self.assertEqual(kept, "40")
        self.assertIn("-n 5000 lowered to 40", self.run_.stdout)

    def test_an_empty_sequence_stops_the_run_before_the_scan(self):
        fasta = self.tmp / "empty.fa"
        fasta.write_text(self.fasta.read_text() + ">blank\n")
        index = self.tmp / "unscanned"
        done = workflow("intervals.sh", "-s", fasta, "-m", MOTIFS, "-g", self.list,
                        "-o", index, "-x", self.tmp / "unpaired")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("no sequence for: blank", done.stderr)
        self.assertFalse((index / "binomial_thresholds.txt").exists())


if __name__ == "__main__":
    unittest.main()
