#!/usr/bin/env python3
"""Write <pairing_dir>/run.json and print a one-line summary.

    run_record.py <workflow> <index_dir> <pairing_dir> [key=value | input:key=path ...]
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

SIGNIFICANCE = 0.05
_BONFERRONI = "Adjusted p-value (Bonf)"


def _lines(path: Path) -> int:
    if not path.is_file():
        return 0
    with path.open("rb") as handle:
        return sum(1 for line in handle if line.strip())


def _digest(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            sha.update(block)
    return sha.hexdigest()


def _results(path: Path) -> tuple[int, int]:
    """(tests, tests significant after Bonferroni). Header rows may repeat:
    the table is a concatenation of per-thread files."""
    tests = significant = 0
    column = None
    with path.open() as handle:
        for line in handle:
            fields = line.rstrip("\n").split("\t")
            if _BONFERRONI in fields:
                column = fields.index(_BONFERRONI)
            elif column is not None and len(fields) > column:
                tests += 1
                significant += float(fields[column]) <= SIGNIFICANCE
    return tests, significant


def _version() -> str | None:
    """PMET_VERSION when set (container builds), else the checked-out commit."""
    if os.environ.get("PMET_VERSION"):
        return os.environ["PMET_VERSION"]
    try:
        done = subprocess.run(["git", "describe", "--always", "--dirty"],
                              cwd=Path(__file__).resolve().parent, capture_output=True, text=True)
    except OSError:
        return None
    return done.stdout.strip() or None


def record(workflow: str, index: Path, out: Path, items: list[str]) -> dict:
    parameters: dict[str, str] = {}
    inputs: dict[str, dict] = {}
    for item in items:
        key, _, value = item.partition("=")
        if key.startswith("input:"):
            path = Path(value)
            entry = {"path": value}
            if path.is_file():
                entry["sha256"] = _digest(path)
            inputs[key[len("input:"):]] = entry
        else:
            parameters[key] = value
    seconds = parameters.pop("run_seconds", None)
    tests, significant = _results(out / "motif_output.txt")
    return {
        "workflow": workflow,
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "run_seconds": int(seconds) if seconds else None,
        "version": _version(),
        "parameters": parameters,
        "inputs": inputs,
        "counts": {
            "motifs": _lines(index / "IC.txt"),
            "indexed_genes": _lines(index / "universe.txt"),
            "gene_rows_used": _lines(out / "genes_used_PMET.txt"),
            "gene_rows_not_found": _lines(out / "genes_not_found.txt"),
            "tests": tests,
            "significant": significant,
        },
        "significance": f"{_BONFERRONI} <= {SIGNIFICANCE}",
    }


def main() -> int:
    if len(sys.argv) < 4:
        print(__doc__, file=sys.stderr)
        return 2
    out = Path(sys.argv[3])
    data = record(sys.argv[1], Path(sys.argv[2]), out, sys.argv[4:])
    (out / "run.json").write_text(json.dumps(data, indent=2) + "\n")
    counts = data["counts"]
    print(f"{counts['tests']} tests, {counts['significant']} significant ({data['significance']}), "
          f"{counts['gene_rows_not_found']} gene rows not in the index -> {out / 'motif_output.txt'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
