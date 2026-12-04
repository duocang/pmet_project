#!/usr/bin/env python3
"""Response baseline for every JSON endpoint.

``response_model`` silently drops fields a model does not declare, so the
bodies the API returns are recorded in a fixture and compared on every run.

Regenerate after an intentional change:

    PMET_UPDATE_BASELINE=1 python3 tests/unit/test_api_contract.py
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from fastapi.testclient import TestClient  # noqa: E402

from pmet_backend.api.main import app  # noqa: E402
from pmet_backend.api.routes import admin as admin_mod  # noqa: E402
from pmet_backend.api.routes import admin_stats  # noqa: E402
from pmet_backend.config import config  # noqa: E402

BASELINE = Path(__file__).resolve().parents[1] / "fixtures" / "api_contract_baseline.json"
TOKEN = "test-admin-token-fixture-do-not-use-in-prod"

DONE = "pmet_aaaaaaaaaaaa"
FAILED = "pmet_bbbbbbbbbbbb"
RUNNING = "pmet_cccccccccccc"

_VOLATILE_KEYS = {
    "session_id", "session_token", "token", "ts", "elapsed_ms", "free_gb",
    "total_gb", "used_pct", "free_pct", "date", "updated_at",
}
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")


class _FrozenNow(datetime):
    """The stats endpoint looks at a rolling window ending today."""

    @classmethod
    def now(cls, tz=None):
        return datetime(2026, 1, 15, tzinfo=tz)


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def _meta(task_id: str, status: str, **extra) -> dict:
    return {
        "task_id": task_id,
        "email": "alice@example.com",
        "mode": "intervals",
        "status": status,
        "created_at": "2026-01-01T00:00:00",
        "started_at": "2026-01-01T00:00:05",
        "ic_threshold": 24,
        "max_match": 5,
        "promoter_num": 5000,
        "fimo_threshold": 0.05,
        "promoter_length": 1000,
        "utr5": "No",
        "promoters_overlap": "NoOverlap",
        "genes_file": f"results/{task_id}/upload/peaks.txt",
        "fasta_file": "data/demos/a.fa",
        "meme_file": "data/demos/a.meme",
        **extra,
    }


def _build_fixture(root: Path) -> dict:
    results = root / "results"
    tasks = results / "tasks"
    conf = root / "configure"
    idx = root / "data" / "precomputed_indexes"
    motifs = root / "data" / "motifs"
    for d in (tasks, conf):
        d.mkdir(parents=True)

    row = "c1\tM1\tM2\t3\t10\t20\t0.001\t0.01\t0.02\t0.03\tG1;G2;G3;\n"
    header = "Cluster\tMotif 1\tMotif 2\ta\tb\tc\traw\tbh\tbonf\tglobal\tGenes\n"

    _write(tasks / f"{DONE}.json", json.dumps(_meta(
        DONE, "completed", completed_at="2026-01-01T00:01:00",
        admin_note="note", result_link="http://x/tasks/a",
        indexing_species="arabidopsis", indexing_motif_db="franco",
    )))
    _write(results / DONE / "indexing" / "universe.txt", "G1\t100\n")
    _write(results / DONE / "pairing" / "motif_output.txt", header + row)
    _write(results / DONE / "pairing" / "genes_used_PMET.txt", "c1\tG1\n")
    _write(results / DONE / "pairing" / "genes_not_found.txt", "G9\n")
    _write(results / DONE / "upload" / "peaks.txt", "c1\tG1\n")
    _write(results / f"{DONE}.zip", "zip")
    _write(results / DONE / "stderr.log", "boom\n")

    _write(tasks / f"{FAILED}.json", json.dumps(_meta(
        FAILED, "failed", completed_at="2026-01-01T00:01:00",
        error_message="Command failed: x",
    )))
    _write(results / FAILED / "indexing" / "universe.txt", "G1\t100\n")
    _write(results / FAILED / "pairing" / "motif_output.txt", header + row)

    _write(tasks / f"{RUNNING}.json", json.dumps(_meta(RUNNING, "running")))
    _write(results / RUNNING / "upload" / "peaks.txt", "c1\tG1\n")
    _write(results / RUNNING / "progress.json", json.dumps({
        "stage": "indexing", "stage_index": 1, "total_stages": 3,
        "label": "Interval indexing", "updated_at": "2026-01-01T00:00:06Z",
    }))

    _write(idx / "arabidopsis" / "universe.txt", "G1\t100\nG2\t100\n")
    _write(idx / "arabidopsis" / "franco" / "fimohits" / "M1.txt", "x\n")
    _write(root / "data" / "app" / "indexing.json", json.dumps({
        "arabidopsis": {"promoter_length": 1000, "utr5": "Yes",
                        "by_motif_db": {"franco": {"max_match": 5}}},
    }))
    _write(root / "data" / "app" / "genomes.json", json.dumps({
        "arabidopsis": {"description": "d", "genome_name": "g", "genome_link": "u",
                        "annotation_name": "a", "annotation_link": "u2"},
    }))
    _write(root / "data" / "app" / "motifdbs.json", json.dumps({"franco": "http://x"}))
    _write(motifs / "franco.meme", "MOTIF a\n")
    for name in ("peaks.txt", "intervals.fa", "motif.meme"):
        _write(root / "data" / "demos" / "intervals" / "indexing" / name, "c1\tG1\n")
    for name in ("a.fa", "a.meme"):
        _write(root / "data" / "demos" / name, "x\n")
    _write(conf / "admin_token.txt", TOKEN + "\n")
    _write(conf / "cpu_configuration.txt", "2\n")

    return dict(
        PROJECT_ROOT=root,
        RESULT_DIR=results,
        TASKS_DIR=tasks,
        CONFIGURE_DIR=conf,
        PRECOMPUTED_INDEXING_DIR=idx,
        PRECOMPUTED_INDEXING_METADATA=root / "data" / "app" / "indexing.json",
        GENOME_METADATA=root / "data" / "app" / "genomes.json",
        MOTIF_DATABASES_METADATA=root / "data" / "app" / "motifdbs.json",
        MOTIFS_DIR=motifs,
        ADMIN_TOKEN=TOKEN,
        PUBLIC_BASE_URL="http://pmet.test",
        NCPU=2,
        SUBMISSIONS_PAUSED=False,
        NOTIFY_ON_SUBMIT=False,
        NOTIFY_USER_ON_START=False,
        ADMIN_NOTIFY_EMAIL="",
        MINHASH_THRESHOLD=None,
        RESULT_RETENTION_DAYS=None,
        EMAIL_USERNAME="",
        EMAIL_PASSWORD="",
        EMAIL_SERVER="",
        EMAIL_ADDRESS="",
        EMAIL_PORT="",
    )


def _normalize(value, root: str, key: str = ""):
    """Null-valued keys are dropped: an absent key and an explicit null mean
    the same thing to the frontend, while a lost *value* still shows up."""
    if key in _VOLATILE_KEYS and value is not None:
        return f"<{type(value).__name__}>"
    if isinstance(value, dict):
        return {k: _normalize(v, root, k) for k, v in sorted(value.items()) if v is not None}
    if isinstance(value, list):
        return [_normalize(v, root, key) for v in value]
    if isinstance(value, str):
        value = value.replace(root, "<root>")
        value = re.sub(r"rerun_(pmet_\w+?)_[0-9a-f]{8}", r"rerun_\1_<hex>", value)
        value = re.sub(r"pmet_(?!aaaa|bbbb|cccc)[0-9a-f]{12}", "pmet_<hex>", value)
        if _ISO.match(value) and not value.startswith("2026-01-01T"):
            return "<time>"
    return value


def collect() -> dict:
    root = Path(tempfile.mkdtemp(prefix="pmet_contract_")).resolve()
    out: dict = {}
    patcher = patch.multiple(config, **_build_fixture(root))
    patcher.start()
    admin_mod._reset_login_state_for_tests()
    client = TestClient(app)
    try:
        def call(name: str, method: str, url: str, **kw):
            r = client.request(method, url, **kw)
            body = r.json()
            if name == "admin.health":
                body = {"checks": sorted(c["name"] for c in body["checks"]),
                        "keys": sorted({k for c in body["checks"] for k in c}
                                       | set(body))}
            if name == "admin.audit":
                body = {"records": body["records"][-1:]}
            if name == "admin.stats":
                body = {**body, "submit_trend": body["submit_trend"][-1:]}
            out[name] = {"status": r.status_code, "body": _normalize(body, str(root))}
            return r.json()

        with patch("pmet_backend.worker.tasks.pmet.run_pmet_task"):
            session = call("files.issue_session", "POST", "/api/files/issue-session")
            sid, tok = session["session_id"], session["session_token"]
            headers = {"X-PMET-Session-Id": sid, "X-PMET-Session-Token": tok}
            up = call("files.upload", "POST", "/api/files/upload", headers=headers,
                      files={"file": ("genes.txt", b"c1\tG1\n")}, data={"file_type": "genes"})
            call("files.use_example", "POST", "/api/files/use-example", data={
                "task_id": sid, "mode": "intervals", "slot": "genes", "session_token": tok})
            call("files.delete", "DELETE", "/api/files/upload",
                 params={"path": up["path"]}, headers=headers)
            call("files.delete_again", "DELETE", "/api/files/upload",
                 params={"path": up["path"]}, headers=headers)
            call("files.preview", "GET", f"/api/files/preview/{DONE}/genes")

            call("tasks.create", "POST", "/api/tasks", json={
                "email": "bob@example.com", "mode": "intervals", "task_id": sid,
                "session_token": tok, "genes_file": "data/demos/intervals/indexing/peaks.txt",
                "fasta_file": "data/demos/intervals/indexing/intervals.fa",
                "meme_file": "data/demos/intervals/indexing/motif.meme"})
            (config.TASKS_DIR / f"{sid}.json").unlink(missing_ok=True)

            for label, task_id in (("done", DONE), ("failed", FAILED), ("running", RUNNING)):
                call(f"tasks.get_{label}", "GET", f"/api/tasks/{task_id}")
            call("tasks.list", "GET", "/api/tasks", params={"email": "alice@example.com"})
            call("tasks.progress_running", "GET", f"/api/tasks/{RUNNING}/progress")
            call("tasks.progress_done", "GET", f"/api/tasks/{DONE}/progress")
            call("tasks.estimate", "POST", "/api/tasks/estimate", json={
                "mode": "intervals", "n_motifs": 10, "n_intervals": 100})
            call("tasks.missing", "GET", "/api/tasks/pmet_nope")

            call("results.rows", "GET", f"/api/results/{DONE}")
            call("results.summary", "GET", f"/api/results/{DONE}/summary")
            call("results.genes_used", "GET", f"/api/results/{DONE}/genes-used")

            call("indexing.list", "GET", "/api/indexing")
            call("indexing.genomes", "GET", "/api/indexing/genomes")
            call("indexing.motif_dbs", "GET", "/api/indexing/motif-databases")
            call("indexing.species", "GET", "/api/indexing/arabidopsis")
            call("indexing.motif_db", "GET", "/api/indexing/arabidopsis/franco")

            call("admin.me_anon", "GET", "/api/admin/me")
            call("admin.login_bad", "POST", "/api/admin/login", json={"token": "no"})
            call("admin.login", "POST", "/api/admin/login", json={"token": TOKEN})
            call("admin.me", "GET", "/api/admin/me")
            call("admin.settings", "GET", "/api/admin/settings")
            call("admin.settings_put", "PUT", "/api/admin/settings", json={
                "notify_on_submit": False, "minhash_threshold": 7,
                "result_retention_days": 30, "admin_notify_email": "a@b.c"})
            with patch.object(admin_stats, "datetime", _FrozenNow):
                call("admin.stats", "GET", "/api/admin/stats", params={"days": 365})
            call("admin.health", "GET", "/api/admin/health/check")
            call("admin.cleanup_preview", "GET", "/api/admin/cleanup/preview")
            call("admin.task_debug", "GET", f"/api/admin/task/{DONE}/debug")
            call("admin.task_note", "PUT", f"/api/admin/task/{DONE}/note", json={"note": "hi"})
            call("admin.task_rerun", "POST", f"/api/admin/task/{DONE}/rerun")
            call("tasks.cancel", "POST", f"/api/tasks/{RUNNING}/cancel", json={"reason": "r"})
            call("admin.audit", "GET", "/api/admin/audit", params={"n": 1})
            config.RESULT_RETENTION_DAYS = None
            config.reload()
            call("admin.cleanup_run", "POST", "/api/admin/cleanup/run")
            client.put("/api/admin/settings", json={"result_retention_days": 0})
            call("admin.cleanup_skipped", "POST", "/api/admin/cleanup/run")
            call("admin.logout", "POST", "/api/admin/logout")
            client.post("/api/admin/login", json={"token": TOKEN})
            call("admin.rotate", "POST", "/api/admin/rotate-token")
    finally:
        client.close()
        patcher.stop()
        admin_mod._reset_login_state_for_tests()
        shutil.rmtree(root, ignore_errors=True)
    return out


class ApiContractBaselineTests(unittest.TestCase):
    maxDiff = None

    def test_responses_match_the_recorded_baseline(self):
        expected = json.loads(BASELINE.read_text())
        actual = collect()
        self.assertEqual(sorted(actual), sorted(expected))
        for name in expected:
            with self.subTest(endpoint=name):
                self.assertEqual(actual[name], expected[name])


if __name__ == "__main__":
    if os.environ.get("PMET_UPDATE_BASELINE"):
        BASELINE.parent.mkdir(parents=True, exist_ok=True)
        BASELINE.write_text(json.dumps(collect(), indent=2, sort_keys=True) + "\n")
        print(f"wrote {BASELINE}")
    else:
        unittest.main()
