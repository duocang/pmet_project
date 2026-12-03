#!/usr/bin/env python3
"""Write the backend's OpenAPI document, the source of the frontend types."""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from pmet_backend.api.main import app  # noqa: E402

OUT = REPO / "apps" / "pmet_frontend" / "lib" / "api" / "openapi.json"

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n")
print(OUT.relative_to(REPO))
