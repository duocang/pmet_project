#!/usr/bin/env python3
"""Static heatmaps: selection matches the recorded reference, files get drawn.

The references in fixtures/heatmap/ were recorded from the R implementation
this replaced. File names are <input>.<unique pairs>.<motif cap>.json.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PLOTTING = REPO / "scripts" / "plotting"
FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "heatmap"
sys.path.insert(0, str(PLOTTING))

import heatmaps  # noqa: E402
import selection as sel  # noqa: E402


class ReferenceTests(unittest.TestCase):
    def test_selection_matches_the_reference(self):
        references = sorted(FIXTURES.glob("*.json"))
        self.assertGreaterEqual(len(references), 20)
        for path in references:
            name, unique, cap, _ = path.name.split(".")
            with self.subTest(path.name):
                want = json.loads(path.read_text())
                got = sel.select(sel.filter_results(sel.read_results(FIXTURES / f"{name}.txt")),
                                 int(cap), unique == "TRUE")
                if want.get("empty"):
                    self.assertIsNone(got)
                    continue
                self.assertEqual(got.motifs, want["motifs_per_cluster"])
                self.assertEqual(got.axis, want["axis"])
                per_cluster = {c: sel.cells(rows, got.axis) for c, rows in got.pairs.items()}
                for cluster, rows in want["cells"].items():
                    expected = {(a, b): v for a, b, v in rows}
                    self.assertEqual(per_cluster[cluster].keys(), expected.keys())
                    for key, value in expected.items():
                        self.assertAlmostEqual(per_cluster[cluster][key], value, delta=0.011)
                if want.get("overlap"):
                    self._check_overlap(want["overlap"], got, per_cluster)

    def _check_overlap(self, rows, got, per_cluster):
        expected = {(a, b): (c, v) for a, b, c, v in rows}
        merged = sel.merged_cells(got)
        self.assertEqual(merged.keys(), expected.keys())
        first = next(iter(per_cluster))
        for key, (cluster, value) in merged.items():
            if cluster == sel.OVERLAPPED and expected[key][0] != sel.OVERLAPPED:
                # The reference only noticed overlaps involving the first
                # cluster; any pair in two or more clusters is one.
                self.assertNotIn(key, per_cluster[first])
                self.assertGreaterEqual(sum(key in c for c in per_cluster.values()), 2)
            else:
                self.assertEqual(cluster, expected[key][0], key)
                self.assertAlmostEqual(value, expected[key][1], delta=0.011)


class SizeTests(unittest.TestCase):
    def test_canvas_is_capped_and_small_plots_stay_small(self):
        width, height = heatmaps.figure_size(30, 2, 13, 40)
        self.assertEqual(height, 40)
        self.assertAlmostEqual(width, 18.8)
        self.assertEqual(heatmaps.figure_size(1000, 4, 100, 20), (20, 20))
        width, height = heatmaps.figure_size(5, 1, 1, 40)
        self.assertLess(width, 10)
        self.assertLess(height, 10)

    def test_font_follows_cell_size(self):
        self.assertLessEqual(heatmaps.font_size(5), 14)
        self.assertGreaterEqual(heatmaps.font_size(1000), 4)


class RenderTests(unittest.TestCase):
    def setUp(self):
        self.out = Path(tempfile.mkdtemp(prefix="pmet_heatmap_"))
        self.addCleanup(shutil.rmtree, self.out, True)

    def _run(self, name: str) -> set[str]:
        subprocess.run([sys.executable, str(PLOTTING / "heatmaps.py"),
                        str(FIXTURES / f"{name}.txt"), str(self.out), "--dpi", "60"],
                       check=True, capture_output=True)
        return {str(p.relative_to(self.out)) for p in self.out.rglob("*") if p.is_file()}

    def test_every_view_is_drawn(self):
        self.assertEqual(self._run("multi"), {
            "heatmap.png", "heatmap_overlap.png", "heatmap_overlap_unique.png",
            "histogram/padj_before_filter.png", "histogram/padj_after_filter.png"})

    def test_single_cluster(self):
        self.assertIn("heatmap_overlap.png", self._run("single"))

    def test_nothing_significant_draws_only_the_input_histogram(self):
        self.assertEqual(self._run("none"), {
            "histogram/padj_before_filter.png", "heatmap.png.empty",
            "heatmap_overlap.png.empty", "heatmap_overlap_unique.png.empty"})


if __name__ == "__main__":
    unittest.main()
