#!/usr/bin/env python3
"""Tests for /api/results/{id}/sites: motif positions and spacing read from the index."""

from __future__ import annotations

import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from fastapi.testclient import TestClient  # noqa: E402

from pmet_backend.api.main import app  # noqa: E402
from pmet_backend.config import config  # noqa: E402
from pmet_backend.services import sites  # noqa: E402

TASK = "pmet_sitestest01"
# gene -> hits of A and of B: (start, stop, strand, p)
HITS_A = {"G1": [(100, 107, "+", 1e-4)], "G2": [(500, 507, "-", 2e-4)], "G3": [(10, 17, "+", 3e-4)]}
HITS_B = {"G1": [(160, 167, "+", 1e-5)], "G2": [(400, 407, "+", 5e-4)], "G4": [(50, 57, "-", 1e-4)]}


def write_txt(path: Path, motif: str, hits: dict) -> None:
    lines = [f"{motif}\t{g}\t{s}\t{e}\t{strand}\t9.0\t{p}\tACGTACGT" for g, hs in hits.items() for s, e, strand, p in hs]
    path.write_text("\n".join(lines) + "\n")


def write_bin(path: Path, motif: str, hits: dict) -> None:
    pool, offsets = b"", {}
    for gene in hits:
        offsets[gene] = len(pool)
        pool += gene.encode() + b"\0"
    records = b"".join(
        struct.pack("<IIIB3xdd", offsets[g], s, e, ord(strand), 9.0, p) for g, hs in hits.items() for s, e, strand, p in hs
    )
    count = sum(len(hs) for hs in hits.values())
    path.write_bytes(struct.pack("<8sIIII", b"PMETBN01", count, len(pool), len(motif), 0) + motif.encode() + pool + records)


class SitesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.results = root / "results"
        self.tasks = root / "tasks"
        index = self.results / TASK / "indexing"
        (index / "fimohits").mkdir(parents=True)
        self.tasks.mkdir()
        write_txt(index / "fimohits" / "A.txt", "A", HITS_A)
        write_bin(index / "fimohits" / "B.bin", "B", HITS_B)
        (index / "promoter_lengths.txt").write_text("G1 1000\nG2 800\nG3 1000\nG4 1000\n")
        pairing = self.results / TASK / "pairing"
        pairing.mkdir()
        header = "Cluster\tMotif 1\tMotif 2\tk\tK\tn\tp\tbh\tbonf\tglobal\tGenes\n"
        pairing.joinpath("motif_output.txt").write_text(header + "c1\tA\tB\t2\t2\t10\t1e-5\t1e-4\t1e-3\t1e-3\tG1;G2;\n")
        (self.tasks / f"{TASK}.json").write_text(json.dumps({"task_id": TASK, "mode": "promoters"}))
        self.patches = [patch.object(config, "RESULT_DIR", self.results), patch.object(config, "TASKS_DIR", self.tasks)]
        for p in self.patches:
            p.start()
        self.client = TestClient(app)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_binary_and_text_files_read_the_same(self):
        root = Path(self.tmp.name)
        write_txt(root / "x.txt", "B", HITS_B)
        write_bin(root / "x.bin", "B", HITS_B)
        self.assertEqual(sites.hits(root / "x.txt"), sites.hits(root / "x.bin"))

    def test_sites_of_a_pair(self):
        r = self.client.get(f"/api/results/{TASK}/sites", params={"cluster": "c1", "a": "A", "b": "B"})
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual([g["gene"] for g in body["genes"]], ["G1", "G2"])
        self.assertEqual(body["genes"][1]["length"], 800)
        self.assertEqual(body["genes"][1]["a"][0], {"start": 500, "stop": 507, "strand": "-", "p": 2e-4})
        spacing = body["spacing"]
        # G1: B 60 bp downstream of A; G2: B 100 bp upstream.
        self.assertEqual(spacing["pairs"], 2)
        bins = spacing["genes"]
        self.assertAlmostEqual(bins[(60 + 1000) // 50], 0.5)
        self.assertAlmostEqual(bins[(-100 + 1000) // 50], 0.5)
        # Only G1 and G2 have both motifs anywhere.
        self.assertEqual(spacing["background_genes"], 2)

    def test_raw_result_tells_its_size(self):
        # The page shows the download against this, as nginx may gzip the body.
        r = self.client.get(f"/api/results/{TASK}/raw")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(int(r.headers["x-content-size"]), len(r.content))

    def test_raw_result_can_hold_only_what_can_pass(self):
        pairing = self.results / TASK / "pairing" / "motif_output.txt"
        header = pairing.read_text().splitlines()[0]
        pairing.write_text(
            header + "\n"
            "c1\tA\tB\t2\t2\t10\t1e-5\t1e-4\t1e-3\t1e-3\tG1;G2;\n"
            "c1\tA\tC\t1\t2\t10\t0.5\t1\t1\t1\tG3;\n"
            "c2\tB\tC\t1\t2\t10\t0.5\t1\t1\t1\tG4;\n"
        )
        r = self.client.get(f"/api/results/{TASK}/raw", params={"significant": "true"})
        self.assertEqual(r.status_code, 200, r.text)
        lines = r.text.splitlines()
        self.assertEqual(lines[0], header)
        self.assertEqual([line.split("\t")[2] for line in lines[1:]], ["B"])
        # Genes of each cluster counted over every row, the dropped ones too.
        self.assertEqual(json.loads(r.headers["x-cluster-genes"]), {"c1": 3, "c2": 1})
        self.assertEqual(int(r.headers["x-content-size"]), len(r.content))

    def test_pair_not_in_the_result(self):
        r = self.client.get(f"/api/results/{TASK}/sites", params={"cluster": "c2", "a": "A", "b": "B"})
        self.assertEqual(r.status_code, 404)

    def test_odd_motif_name_is_refused(self):
        self.assertIsNone(sites.hit_file(self.results / TASK / "indexing", "../A"))


if __name__ == "__main__":
    unittest.main()
