#!/usr/bin/env python3
"""State handling of apps/pmet_backend/worker/tasks/pmet.py::run_pmet_task.

The task JSON on disk is shared by the API (cancel), the liveness
watchdog and the celery worker. A terminal state written by one of the
first two must survive whatever the worker does afterwards.

The task runs eagerly through celery's `apply`, so retries happen for
real; only the workflow subprocess, SMTP and the process killer are
stubbed.

Run via tests/unit/run.sh. Exits non-zero on any assertion failure.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from pmet_backend.api.routes import admin_tasks  # noqa: E402
from pmet_backend.config import config  # noqa: E402
from pmet_backend.services.executor import PMETExecutor  # noqa: E402
from pmet_backend.services.mail import MailService  # noqa: E402
from pmet_backend.worker import watchdog as wd  # noqa: E402
from pmet_backend.worker.tasks import pmet as worker  # noqa: E402

TASK_ID = "pmet_state_test"


class WorkerTaskStateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="pmet_worker_test_"))
        (self.tmp / "tasks").mkdir()
        (self.tmp / TASK_ID).mkdir()
        self.task_file = self.tmp / "tasks" / f"{TASK_ID}.json"
        self.meta = {
            "task_id": TASK_ID,
            "mode": "promoters_pre",
            "email": "user@example.com",
            "status": "pending",
            "created_at": datetime.utcnow().isoformat(),
        }
        self.task_file.write_text(json.dumps(self.meta))

        self.executions = 0
        self.mails: list[str] = []
        patches = [
            patch.multiple(config, RESULT_DIR=self.tmp, TASKS_DIR=self.tmp / "tasks"),
            patch.object(PMETExecutor, "preflight_check", return_value=None),
            patch.object(wd, "kill_process_tree", return_value=[]),
        ]
        for name in [n for n in dir(MailService) if n.startswith("send_")]:
            patches.append(
                patch.object(
                    MailService,
                    name,
                    lambda _self, *a, _name=name, **k: self.mails.append(_name),
                )
            )
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _run(self, execute):
        def counting_execute(_self, task_meta):
            self.executions += 1
            return execute(task_meta)

        with patch.object(PMETExecutor, "execute", counting_execute):
            return worker.run_pmet_task.apply(
                args=[dict(self.meta), str(self.tmp / TASK_ID)]
            )

    def _stored(self) -> dict:
        return json.loads(self.task_file.read_text())

    def _watchdog_kills_during_run(self, _meta):
        """What really happens: watchdog marks failed, kills the tree, the
        subprocess exits non-zero."""
        self.assertIsNotNone(wd._kill_if_stale(self.task_file, threshold_sec=0))
        return {"success": False, "error": "Command failed: Terminated"}

    def test_task_cancelled_while_queued_does_not_run(self):
        self.task_file.write_text(json.dumps({**self.meta, "status": "cancelled"}))

        self._run(lambda _m: {"success": False, "error": "should not run"})

        self.assertEqual(self.executions, 0)
        self.assertEqual(self._stored()["status"], "cancelled")
        self.assertEqual(self.mails, [])

    def test_watchdog_kill_is_final_and_not_retried(self):
        self._run(self._watchdog_kills_during_run)

        self.assertEqual(self.executions, 1)
        stored = self._stored()
        self.assertEqual(stored["status"], "failed")
        self.assertIn("liveness probe", stored["error_message"])
        # The watchdog sends no mail, so the worker still has to.
        self.assertEqual(self.mails.count("send_failed_notification"), 1)

    def test_redelivered_task_killed_by_watchdog_does_not_run(self):
        self.task_file.write_text(json.dumps({**self.meta, "status": "running",
                                              "started_at": "2020-01-01T00:00:00"}))
        wd._kill_if_stale(self.task_file, threshold_sec=60)

        self._run(lambda _m: {"success": False, "error": "should not run"})

        self.assertEqual(self.executions, 0)
        self.assertEqual(self._stored()["status"], "failed")

    def test_ordinary_failure_is_still_retried(self):
        self._run(lambda _m: {"success": False, "error": "transient glitch"})

        self.assertEqual(self.executions, 1 + worker.run_pmet_task.max_retries)
        self.assertEqual(self._stored()["status"], "failed")

    def test_success_on_retry_clears_the_error_and_keeps_admin_edits(self):
        def execute(_meta):
            self.task_file.write_text(json.dumps({**self._stored(), "admin_note": "look here"}))
            return {"success": self.executions > 1, "error": "transient glitch"}

        self._run(execute)

        stored = self._stored()
        self.assertEqual((stored["status"], stored["admin_note"]), ("completed", "look here"))
        self.assertNotIn("error_message", stored)

    def _cancel(self):
        self.task_file.write_text(json.dumps({**self._stored(), "status": "cancelled"}))

    def test_cancel_stops_the_running_workflow(self):
        """Also one that arrives before the workflow starts, e.g. during the "started" mail."""
        for delay in (0, 1):
            self.task_file.write_text(json.dumps(self.meta))
            done = self.tmp / "done"
            command = ["bash", "-c", f"sleep 8; touch {done}"]
            timer = threading.Timer(delay, self._cancel)
            started = time.monotonic()
            with patch.object(PMETExecutor, "_validate_runtime_dependencies", return_value=None), \
                 patch.object(PMETExecutor, "_build_promoters_pre_cmd", return_value=command), \
                 patch.object(MailService, "send_started_notification", lambda *a, **k: timer.start() or delay or timer.join()):
                worker.run_pmet_task.apply(args=[dict(self.meta), str(self.tmp / TASK_ID)])
            self.assertLess(time.monotonic() - started, 7)
            self.assertFalse(done.exists())
            self.assertEqual(self._stored()["status"], "cancelled")

    def test_finished_workflow_wins_over_a_late_watchdog_mark(self):
        """The results exist, so the task is completed, not failed."""
        def kill_then_succeed(_meta):
            self.assertIsNotNone(wd._kill_if_stale(self.task_file, threshold_sec=0))
            return {"success": True}

        self._run(kill_then_succeed)

        stored = self._stored()
        self.assertEqual(stored["status"], "completed")
        self.assertNotIn("killed_by", stored)
        self.assertEqual(self.mails.count("send_result_notification"), 1)

    def test_packaging_counts_as_progress(self):
        """progress.json is gone once the workflow exits; zipping a long run
        must not look like a hang, and the heartbeat stays out of the zip."""
        seen = {}
        real_zip = worker.StorageService.zip_results

        def zip_while_watched(service, result_dir, task_id):
            self.task_file.write_text(json.dumps(
                {**self._stored(), "started_at": "2020-01-01T00:00:00"}))
            seen["killed"] = wd._kill_if_stale(self.task_file, threshold_sec=60)
            path = real_zip(service, result_dir, task_id)
            seen["names"] = zipfile.ZipFile(path).namelist()
            return path

        (self.tmp / TASK_ID / "out.txt").write_text("x")
        with patch.object(worker.StorageService, "zip_results", zip_while_watched):
            self._run(lambda _m: {"success": True})

        self.assertIsNone(seen["killed"])
        self.assertEqual(seen["names"], ["out.txt"])
        self.assertFalse((self.tmp / TASK_ID / "progress.json").exists())
        self.assertEqual(self._stored()["status"], "completed")

    def test_admin_rerun_drops_the_watchdog_marker(self):
        self._run(self._watchdog_kills_during_run)

        with patch.object(worker, "run_pmet_task") as queued, \
             patch.object(admin_tasks.audit, "emit"), \
             patch.object(admin_tasks, "_client_ip", return_value="test"):
            import asyncio
            asyncio.run(admin_tasks.task_rerun(TASK_ID, request=None))

        self.meta = queued.delay.call_args.args[0]
        self.task_file = self.tmp / "tasks" / f"{self.meta['task_id']}.json"
        self.executions = 0
        self._run(lambda _m: {"success": False, "error": "transient glitch"})

        self.assertEqual(self.executions, 1 + worker.run_pmet_task.max_retries)

    def test_concurrent_task_writes_never_tear_or_lose_updates(self):
        from pmet_backend.task_store import task_lock, write_task_meta

        stop = threading.Event()
        errors: list[Exception] = []

        def reader():
            while not stop.is_set():
                try:
                    data = json.loads(self.task_file.read_text())
                    if not isinstance(data, dict) or data.get("task_id") != TASK_ID:
                        errors.append(ValueError(f"bad payload: {data!r}"))
                except Exception as exc:
                    errors.append(exc)

        def incrementer(key: str):
            for i in range(1, 101):
                with task_lock(self.task_file):
                    cur = json.loads(self.task_file.read_text())
                    cur[key] = i
                    write_task_meta(self.task_file, cur)

        r = threading.Thread(target=reader)
        w1 = threading.Thread(target=incrementer, args=("w1",))
        w2 = threading.Thread(target=incrementer, args=("w2",))
        r.start(); w1.start(); w2.start()
        w1.join(); w2.join()
        stop.set(); r.join()

        self.assertEqual(errors, [])
        stored = self._stored()
        self.assertEqual((stored.get("w1"), stored.get("w2")), (100, 100))
        self.assertEqual([p.name for p in (self.tmp / "tasks").glob("*.json")], [f"{TASK_ID}.json"])

    def test_other_users_can_read_the_task_file(self):
        """make deploy looks for running tasks as a host user, not as the
        container's root, and would restart under them."""
        from pmet_backend.task_store import write_task_meta

        write_task_meta(self.task_file, {"status": "running"})
        self.assertEqual(self.task_file.stat().st_mode & 0o777, 0o644)


if __name__ == "__main__":
    unittest.main(verbosity=2)
