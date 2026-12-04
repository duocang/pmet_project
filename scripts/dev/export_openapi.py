#!/usr/bin/env python3
"""Write the backend's OpenAPI document, the source of the frontend types."""

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))

from pmet_backend.api.main import app  # noqa: E402

OUT = REPO / "apps" / "pmet_frontend" / "lib" / "api" / "openapi.json"

document = app.openapi()
# FastAPI takes this text from the Python library, which renamed it in 3.13
# ("Unprocessable Content"). The document must not depend on who generates it.
for operations in document.get("paths", {}).values():
    for operation in operations.values():
        if isinstance(operation, dict) and "422" in operation.get("responses", {}):
            operation["responses"]["422"]["description"] = "Unprocessable Entity"

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(document, indent=2, sort_keys=True) + "\n")
print(OUT.relative_to(REPO))
