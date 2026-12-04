#!/usr/bin/env python3
"""The published contract: every endpoint is typed and errors share a shape."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from fastapi.testclient import TestClient  # noqa: E402

from pmet_backend.api.main import app  # noqa: E402


class SchemaTests(unittest.TestCase):
    def test_every_json_success_response_names_a_schema(self):
        untyped = []
        for path, ops in app.openapi()["paths"].items():
            for method, op in ops.items():
                content = op["responses"]["200"].get("content", {})
                if "application/json" in content and not content["application/json"].get("schema"):
                    untyped.append(f"{method.upper()} {path}")
        self.assertEqual(untyped, [])


class ErrorShapeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_validation_error_detail_is_a_readable_string(self):
        r = self.client.post("/api/tasks", json={
            "email": "a@example.com", "mode": "intervals", "genes_file": "g",
            "fasta_file": "f", "meme_file": "m", "fimo_threshold": 5})
        self.assertEqual(r.status_code, 422)
        body = r.json()
        self.assertEqual(body["detail"], "fimo_threshold: Input should be less than or equal to 1")
        self.assertEqual(body["errors"], [
            {"field": "fimo_threshold", "message": "Input should be less than or equal to 1"}])

    def test_whole_model_error_has_no_field_prefix(self):
        r = self.client.post("/api/tasks", json={
            "email": "a@example.com", "mode": "intervals", "genes_file": "g"})
        self.assertEqual(r.json()["detail"], "mode intervals requires: fasta_file, meme_file")

    def test_http_errors_keep_the_string_detail(self):
        r = self.client.get("/api/tasks/pmet_nope")
        self.assertEqual((r.status_code, r.json()), (404, {"detail": "Task not found"}))


if __name__ == "__main__":
    unittest.main()
