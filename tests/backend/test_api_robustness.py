#!/usr/bin/env python3
"""Hand-edited files on disk and a misbehaving session store must degrade,
not turn working endpoints into 500s or leave sessions behind."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from fastapi.testclient import TestClient  # noqa: E402

from pmet_backend.api import admin_sessions  # noqa: E402
from pmet_backend.api.main import app  # noqa: E402
from pmet_backend.api.routes import admin as admin_mod  # noqa: E402
from pmet_backend.config import config  # noqa: E402

TOKEN = "test-admin-token-fixture-do-not-use-in-prod"
NEW_TOKEN = "test-admin-token-replacement-fixture"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="pmet_robust_test_"))
        (self.tmp / "tasks").mkdir()
        (self.tmp / "idx" / "sp" / "db").mkdir(parents=True)
        self.token_file = self.tmp / "admin_token.txt"
        self.token_file.write_text(TOKEN + "\n")
        patcher = patch.multiple(
            config, CONFIGURE_DIR=self.tmp, TASKS_DIR=self.tmp / "tasks", RESULT_DIR=self.tmp,
            ADMIN_TOKEN=TOKEN, PRECOMPUTED_INDEXING_DIR=self.tmp / "idx",
            PRECOMPUTED_INDEXING_METADATA=self.tmp / "indexing.json",
            GENOME_METADATA=self.tmp / "genomes.json")
        patcher.start()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.addCleanup(admin_mod._reset_login_state_for_tests)
        self.addCleanup(patcher.stop)
        admin_mod._reset_login_state_for_tests()
        self.client = TestClient(app, raise_server_exceptions=False)

    def login(self):
        self.assertEqual(self.client.post("/api/admin/login", json={"token": TOKEN}).status_code, 200)


class EditedFileTests(Base):
    def test_bad_index_parameter_is_dropped_not_fatal(self):
        (self.tmp / "indexing.json").write_text(json.dumps(
            {"sp": {"ic_threshold": 4.5, "utr5": True, "max_match": 5}}))
        r = self.client.get("/api/indexing")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["entries"][0]["fixed_params"], {"max_match": 5})

    def test_non_text_genome_metadata_is_ignored(self):
        (self.tmp / "genomes.json").write_text(json.dumps({"sp": {"description": 7, "genome_name": "g"}}))
        for url in ("/api/indexing/genomes", "/api/indexing/sp"):
            r = self.client.get(url)
            self.assertEqual(r.status_code, 200, f"{url}: {r.text}")

    def test_incomplete_audit_line_is_skipped(self):
        (self.tmp / "admin_audit.jsonl").write_text('{"action": "manual"}\n')
        self.login()
        r = self.client.get("/api/admin/audit")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([x["action"] for x in r.json()["records"]], ["login_ok"])

    def test_partial_runtime_estimate_is_recomputed(self):
        (self.tmp / "tasks" / "pmet_x.json").write_text(json.dumps({
            "task_id": "pmet_x", "email": "a@example.com", "mode": "intervals",
            "status": "completed", "created_at": "2026-01-01T00:00:00",
            "runtime_estimate": {"estimate_seconds": 1}}))
        r = self.client.get("/api/tasks/pmet_x")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("factors", r.json()["runtime_estimate"])


class SessionSafetyTests(Base):
    def test_replacing_the_token_ends_existing_sessions(self):
        self.login()
        config.ADMIN_TOKEN = NEW_TOKEN  # as after editing the file and restarting
        self.assertFalse(self.client.get("/api/admin/me").json()["is_admin"])
        self.assertEqual(self.client.get("/api/admin/settings").status_code, 401)

    def _break_writes(self):
        def refuse(*_a, **_k):
            raise admin_sessions.SessionStoreUnavailable("read only")
        for name in ("clear", "remove"):
            p = patch.object(admin_mod._sessions, name, refuse)
            p.start()
            self.addCleanup(p.stop)

    def test_failed_rotation_leaves_the_token_alone(self):
        self.login()
        self._break_writes()
        self.assertEqual(self.client.post("/api/admin/rotate-token").status_code, 503)
        self.assertEqual(self.token_file.read_text().strip(), TOKEN)

    def test_logout_clears_the_cookie_even_if_the_store_refuses(self):
        self.login()
        self._break_writes()
        r = self.client.post("/api/admin/logout")
        self.assertEqual(r.status_code, 503)
        self.assertIn("could not be revoked", r.json()["detail"])
        self.assertIn("pmet_admin=", r.headers.get("set-cookie", ""))
        self.assertFalse(self.client.get("/api/admin/me").json()["is_admin"])


if __name__ == "__main__":
    unittest.main()
