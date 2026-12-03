#!/usr/bin/env python3
"""Access control for GET /api/tasks.

Anonymous callers may only look tasks up by an exact email address or an
exact task id. Listing everything and substring search are admin-only —
either one lets a stranger harvest other users' emails and task ids.
"""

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

from pmet_backend.api.main import app  # noqa: E402
from pmet_backend.api.routes import admin as admin_mod  # noqa: E402
from pmet_backend.config import config  # noqa: E402

FIXTURE_TOKEN = "test-admin-token-fixture-do-not-use-in-prod"
ALICE = "pmet_aaaaaaaaaaaa"
ALICE_2 = "pmet_cccccccccccc"
BOB = "pmet_bbbbbbbbbbbb"


class ListTasksAuthBase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="pmet_list_auth_test_"))
        tasks_dir = self.tmp / "tasks"
        tasks_dir.mkdir()
        self.cfg_patch = patch.multiple(
            config,
            TASKS_DIR=tasks_dir,
            RESULT_DIR=self.tmp,
            CONFIGURE_DIR=self.tmp,
            ADMIN_TOKEN=FIXTURE_TOKEN,
        )
        self.cfg_patch.start()
        for task_id, email in (
            (ALICE, "alice@example.com"),
            (ALICE_2, "alice@example.com"),
            (BOB, "bob@example.com"),
        ):
            (tasks_dir / f"{task_id}.json").write_text(json.dumps({
                "task_id": task_id,
                "email": email,
                "mode": "promoters_pre",
                "status": "completed",
                "created_at": "2026-01-01T00:00:00",
            }))
        admin_mod._reset_login_state_for_tests()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.cfg_patch.stop()
        admin_mod._reset_login_state_for_tests()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _ids(self, query: str) -> set[str]:
        r = self.client.get(f"/api/tasks{query}")
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        ids = {t["task_id"] for t in body["tasks"]}
        self.assertEqual(body["total"], len(ids))
        return ids

    def _assert_denied(self, query: str):
        r = self.client.get(f"/api/tasks{query}")
        self.assertEqual(r.status_code, 401, r.text)
        self.assertNotIn("example.com", r.text)


class AnonymousListTasksTests(ListTasksAuthBase):
    def test_no_filter_is_denied(self):
        self._assert_denied("")
        self._assert_denied("?limit=200&offset=0")

    def test_blank_filters_are_denied(self):
        self._assert_denied("?email=")
        self._assert_denied("?task_id=")
        self._assert_denied("?email=%20%20&task_id=%20")

    def test_forged_cookie_is_denied(self):
        self.client.cookies.set("pmet_admin", FIXTURE_TOKEN)
        self._assert_denied("")

    def test_exact_email_returns_only_that_users_tasks(self):
        self.assertEqual(self._ids("?email=alice@example.com"), {ALICE, ALICE_2})

    def test_partial_email_matches_nothing(self):
        self.assertEqual(self._ids("?email=example.com"), set())
        self.assertEqual(self._ids("?email=alice"), set())

    def test_exact_task_id_returns_that_task(self):
        self.assertEqual(self._ids(f"?task_id={BOB}"), {BOB})

    def test_surrounding_whitespace_is_ignored(self):
        self.assertEqual(self._ids(f"?task_id=%20{BOB}%20"), {BOB})

    def test_partial_task_id_matches_nothing(self):
        for fragment in ("pmet_", "p", BOB[:-1], BOB[1:]):
            self.assertEqual(self._ids(f"?task_id={fragment}"), set(), fragment)

    def test_both_filters_must_match(self):
        self.assertEqual(
            self._ids(f"?email=alice@example.com&task_id={ALICE}"), {ALICE})
        self.assertEqual(
            self._ids(f"?email=alice@example.com&task_id={BOB}"), set())

    def test_partial_task_id_with_valid_email_matches_nothing(self):
        self.assertEqual(
            self._ids("?email=alice@example.com&task_id=pmet_"), set())


class AdminListTasksTests(ListTasksAuthBase):
    def setUp(self):
        super().setUp()
        r = self.client.post("/api/admin/login", json={"token": FIXTURE_TOKEN})
        self.assertEqual(r.status_code, 200, r.text)

    def test_no_filter_lists_everything(self):
        self.assertEqual(self._ids(""), {ALICE, ALICE_2, BOB})

    def test_task_id_substring_search(self):
        self.assertEqual(self._ids("?task_id=bbbb"), {BOB})

    def test_email_filter(self):
        self.assertEqual(self._ids("?email=bob@example.com"), {BOB})

    def test_unconfigured_admin_does_not_open_the_list(self):
        with patch.object(config, "ADMIN_TOKEN", ""):
            self._assert_denied("")

    def test_logout_revokes_listing(self):
        self.assertEqual(self.client.post("/api/admin/logout").status_code, 200)
        self._assert_denied("")


if __name__ == "__main__":
    unittest.main(verbosity=2)
