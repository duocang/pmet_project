#!/usr/bin/env python3
"""Backend input handling: runtime calibration / history paths, TaskCreate
constraints, and non-blocking uploads.

Run via tests/unit/run.sh. Exits non-zero on any assertion failure.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from pydantic import ValidationError

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from pmet_backend.api import upload_sessions  # noqa: E402
from pmet_backend.api.main import app  # noqa: E402
from pmet_backend.api.models.task import TaskCreate  # noqa: E402
from pmet_backend.api.routes import files as files_route  # noqa: E402
from pmet_backend.api.routes import tasks as tasks_route  # noqa: E402
from pmet_backend.config import config  # noqa: E402
from pmet_backend.worker.tasks import pmet as worker  # noqa: E402


class _TmpLayout(unittest.TestCase):
    """PROJECT_ROOT and CONFIGURE_DIR in a scratch tree."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="pmet_inputs_test_"))
        self.configure = self.tmp / "deploy" / "configure"
        self.configure.mkdir(parents=True)
        p = patch.multiple(config, PROJECT_ROOT=self.tmp, CONFIGURE_DIR=self.configure)
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.tmp, True)


class RuntimeFileTests(_TmpLayout):
    def test_calibration_is_read_from_configure_dir(self):
        (self.configure / "runtime_calibration.json").write_text(
            json.dumps({"intervals": {"base_seconds": 4242}})
        )

        self.assertEqual(
            tasks_route._load_runtime_calibration(),
            {"intervals": {"base_seconds": 4242}},
        )

    @unittest.skipIf(hasattr(os, "geteuid") and os.geteuid() == 0, "root ignores chmod")
    def test_history_is_recorded_when_data_is_read_only(self):
        data = self.tmp / "data"
        (data / "app").mkdir(parents=True)
        for d in (data / "app", data):
            d.chmod(0o555)
            self.addCleanup(d.chmod, 0o755)

        worker._log_runtime_history({"task_id": "pmet_hist", "mode": "intervals"})

        history = self.configure / "runtime_history.jsonl"
        self.assertTrue(history.is_file(), "runtime history was silently dropped")
        self.assertEqual(json.loads(history.read_text())["task_id"], "pmet_hist")


REQUIRED_FILES = {
    "promoters_pre": ("genes_file", "premade_index"),
    "promoters": ("genes_file", "fasta_file", "gff3_file", "meme_file"),
    "intervals": ("genes_file", "fasta_file", "meme_file"),
}


def _payload(mode: str = "promoters", **overrides) -> dict:
    payload = {"email": "user@example.com", "mode": mode}
    payload.update({name: f"some/{name}" for name in REQUIRED_FILES[mode]})
    payload.update(overrides)
    return payload


class TaskCreateConstraintTests(unittest.TestCase):
    def assertRejected(self, field: str, value):
        with self.subTest(field=field, value=value):
            with self.assertRaises(ValidationError):
                TaskCreate(**_payload(**{field: value}))

    def assertAccepted(self, field: str, value):
        with self.subTest(field=field, value=value):
            self.assertEqual(getattr(TaskCreate(**_payload(**{field: value})), field), value)

    def test_promoter_num(self):
        for value in (0, -1, 1_000_001):
            self.assertRejected("promoter_num", value)
        for value in (1, 2000, 10000):
            self.assertAccepted("promoter_num", value)

    def test_fimo_threshold(self):
        for value in (0, -0.1, 1.5, float("nan"), float("inf")):
            self.assertRejected("fimo_threshold", value)
        for value in (0.000001, 0.05, 1.0):
            self.assertAccepted("fimo_threshold", value)

    def test_promoter_length(self):
        for value in (0, -500, 100_001, None):
            self.assertRejected("promoter_length", value)
        for value in (1, 500, 2000):
            self.assertAccepted("promoter_length", value)

    def test_utr5(self):
        for value in ("maybe", "", None):
            self.assertRejected("utr5", value)
        for value in ("Yes", "No"):
            self.assertAccepted("utr5", value)

    def test_promoters_overlap(self):
        for value in ("nooverlapp", "", None):
            self.assertRejected("promoters_overlap", value)
        for value in ("NoOverlap", "AllowOverlap"):
            self.assertAccepted("promoters_overlap", value)

    def test_each_mode_requires_its_files(self):
        for mode, required in REQUIRED_FILES.items():
            TaskCreate(**_payload(mode))
            for name in required:
                for empty in (None, ""):
                    with self.subTest(mode=mode, missing=name, value=empty):
                        with self.assertRaisesRegex(ValidationError, name):
                            TaskCreate(**_payload(mode, **{name: empty}))

    def test_shipped_precomputed_params_are_accepted(self):
        """promoters_pre submits the index's fixed_params verbatim."""
        metadata = json.loads((REPO / "data" / "app" / "indexing_metadata.json").read_text())
        for species, entry in metadata.items():
            if species.startswith("_"):
                continue
            base = {k: v for k, v in entry.items() if k != "by_motif_db"}
            for override in [{}, *entry.get("by_motif_db", {}).values()]:
                with self.subTest(species=species):
                    TaskCreate(**_payload("promoters_pre", **{**base, **override}))


class UploadConcurrencyTests(unittest.TestCase):
    def test_upload_copy_does_not_block_the_event_loop(self):
        upload_sessions._SESSIONS.clear()
        session = upload_sessions.issue_upload_session()
        self.addCleanup(shutil.rmtree, config.RESULT_DIR / session["session_id"], True)

        loop_ran = threading.Event()
        seen_during_copy: list[bool] = []
        real_copy = files_route._copy_capped

        def slow_copy(*args, **kwargs):
            # Only returns True if the event loop can run while we're here.
            seen_during_copy.append(loop_ran.wait(timeout=2))
            return real_copy(*args, **kwargs)

        async def scenario():
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                upload = asyncio.create_task(client.post(
                    "/api/files/upload",
                    files={"file": ("genes.txt", b"AT1G01010\n", "text/plain")},
                    data={"file_type": "genes"},
                    headers={
                        "X-PMET-Session-Id": session["session_id"],
                        "X-PMET-Session-Token": session["session_token"],
                    },
                ))

                async def tick():
                    while not upload.done():
                        loop_ran.set()
                        await asyncio.sleep(0.01)

                ticker = asyncio.create_task(tick())
                response = await upload
                await ticker
                return response

        def copy_after_clear(*args, **kwargs):
            loop_ran.clear()
            return slow_copy(*args, **kwargs)

        with patch.object(files_route, "_copy_capped", copy_after_clear):
            response = asyncio.run(scenario())

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(seen_during_copy, [True], "event loop was blocked during the copy")


if __name__ == "__main__":
    unittest.main(verbosity=2)
