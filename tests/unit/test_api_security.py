#!/usr/bin/env python3
"""Cross-origin policy, cookie flags and the admin session store."""

from __future__ import annotations

import os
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
from pmet_backend.api.main import app, cors_origins, create_app  # noqa: E402
from pmet_backend.api.routes import admin as admin_mod  # noqa: E402
from pmet_backend.config import config  # noqa: E402

TOKEN = "test-admin-token-fixture-do-not-use-in-prod"


class CorsTests(unittest.TestCase):
    def _preflight(self, application, origin: str):
        return TestClient(application).options("/api/tasks", headers={
            "Origin": origin, "Access-Control-Request-Method": "GET"})

    def test_same_origin_only_by_default(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PMET_CORS_ORIGINS", None)
            r = self._preflight(create_app(), "https://evil.example")
        self.assertNotIn("access-control-allow-origin", r.headers)

    def test_listed_origins_are_allowed_and_others_are_not(self):
        with patch.dict(os.environ, {"PMET_CORS_ORIGINS": "http://localhost:3000, http://a.test"}):
            self.assertEqual(cors_origins(), ["http://localhost:3000", "http://a.test"])
            application = create_app()
        ok = self._preflight(application, "http://a.test")
        self.assertEqual(ok.headers["access-control-allow-origin"], "http://a.test")
        self.assertNotIn("access-control-allow-origin",
                         self._preflight(application, "https://evil.example").headers)


class CookieTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="pmet_sec_test_"))
        self.patch = patch.multiple(config, CONFIGURE_DIR=self.tmp, ADMIN_TOKEN=TOKEN,
                                    PUBLIC_BASE_URL="https://pmet.example")
        self.patch.start()
        admin_mod._reset_login_state_for_tests()

    def tearDown(self):
        self.patch.stop()
        admin_mod._reset_login_state_for_tests()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _cookie(self, **headers) -> str:
        r = TestClient(app).post("/api/admin/login", json={"token": TOKEN}, headers=headers)
        self.assertEqual(r.status_code, 200, r.text)
        return r.headers["set-cookie"].lower()

    def test_plain_http_on_another_host_stays_usable(self):
        self.assertNotIn("secure", self._cookie())

    def test_forwarded_https_marks_the_cookie_secure(self):
        self.assertIn("secure", self._cookie(**{"X-Forwarded-Proto": "https"}))

    def test_public_https_host_behind_a_tls_edge_is_secure(self):
        self.assertIn("secure", self._cookie(**{"Host": "pmet.example",
                                                "X-Forwarded-Proto": "http"}))


class FakeRedis:
    def __init__(self):
        self.data: dict[str, object] = {}
        self.ttls: dict[str, int] = {}
        self.down = False

    def _check(self):
        if self.down:
            raise admin_sessions.redis.ConnectionError("down")

    def set(self, key, value, ex):
        self._check()
        self.data[key] = value.encode()
        self.ttls[key] = ex

    def get(self, key):
        self._check()
        return self.data.get(key)

    def delete(self, *keys):
        self._check()
        for key in keys:
            self.data.pop(key, None)

    def scan_iter(self, match):
        self._check()
        return [k for k in self.data if k.startswith(match.rstrip("*"))]


class RedisSessionTests(unittest.TestCase):
    def setUp(self):
        self.redis = FakeRedis()
        self.store = admin_sessions.RedisSessions(self.redis)

    def test_sessions_live_in_redis_with_an_expiry(self):
        self.store.add("abc", "owner", 60)
        self.assertEqual(self.redis.ttls, {"pmet:admin:session:abc": 60})
        # A second instance (another process, or after a restart) sees it.
        self.assertEqual(admin_sessions.RedisSessions(self.redis).get("abc"), "owner")

    def test_remove_and_clear(self):
        self.store.add("a", "o", 60)
        self.store.add("b", "o", 60)
        self.redis.data["unrelated"] = b"1"
        self.store.remove("a")
        self.assertIsNone(self.store.get("a"))
        self.store.clear()
        self.assertEqual(list(self.redis.data), ["unrelated"])

    def test_outage_reads_as_logged_out_and_login_reports_it(self):
        self.redis.down = True
        self.assertIsNone(self.store.get("abc"))
        with self.assertRaises(admin_sessions.SessionStoreUnavailable):
            self.store.add("abc", "o", 60)

    def test_redis_is_chosen_only_when_configured(self):
        with patch.dict(os.environ, {"REDIS_URL": "redis://example:6379/0"}):
            self.assertIsInstance(admin_sessions.build_store(), admin_sessions.RedisSessions)
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("REDIS_URL", None)
            self.assertIsInstance(admin_sessions.build_store(), admin_sessions.MemorySessions)


if __name__ == "__main__":
    unittest.main()
