#!/usr/bin/env python3
"""Run the real workflows and compare their results with recorded checksums.

    python3 tests/e2e/run.py            # demo inputs, under a minute
    python3 tests/e2e/run.py --full     # adds TAIR10 promoter and element runs
    python3 tests/e2e/run.py --update   # record new checksums (with --full for all)

Needs `make build`, the MEME suite and bedtools on PATH. The checksum is of the
sorted lines of each file, so only content changes fail.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
GOLDEN = Path(__file__).with_name("expected.json")
OUT = Path("results/tests/e2e")
DEMO = "data/demos/promoters/pairing/demo"
TAIR10 = REPO / "data/reference/TAIR10.fasta"

CASES = {
    "pair": (False, ["pair.sh", "-d", DEMO, "-g", f"{DEMO}/gene.txt", "-o", f"{OUT}/pair"],
             ["pair/motif_output.txt"]),
    "intervals": (False, ["intervals.sh", "-o", f"{OUT}/intervals/indexing", "-x", f"{OUT}/intervals/pairing"],
                  ["intervals/indexing/IC.txt", "intervals/pairing/motif_output.txt"]),
    "promoter": (True, ["promoter.sh", "-t", "8", "-o", f"{OUT}/promoter/indexing", "-x", f"{OUT}/promoter/pairing"],
                 ["promoter/indexing/universe.txt", "promoter/indexing/binomial_thresholds.txt",
                  "promoter/pairing/motif_output.txt"]),
    "elements": (True, ["elements.sh", "-e", "3UTR", "-t", "8", "-g", "data/genes/salt_top300.txt",
                        "-o", f"{OUT}/elements"],
                 ["elements/indexing/universe.txt", "elements/pairing/salt_top300/motif_output.txt"]),
}


def checksum(path: Path) -> str:
    return hashlib.sha256(b"\n".join(sorted(path.read_bytes().splitlines()))).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--full", action="store_true")
    parser.add_argument("--update", action="store_true")
    args = parser.parse_args()
    expected = json.loads(GOLDEN.read_text()) if GOLDEN.exists() else {}
    failures = 0
    (REPO / OUT).mkdir(parents=True, exist_ok=True)
    for name, (slow, command, files) in CASES.items():
        if slow and not args.full:
            continue
        if slow and not TAIR10.exists():
            print(f"FAIL {name}: TAIR10 missing; run scripts/fetch_data.sh --reference")
            failures += 1
            continue
        log = REPO / OUT / f"{name}.log"
        with log.open("w") as handle:
            code = subprocess.run(["bash", f"scripts/workflows/{command[0]}", *command[1:]],
                                  cwd=REPO, stdout=handle, stderr=subprocess.STDOUT).returncode
        if code:
            print(f"FAIL {name}: exit {code}, see {log}")
            failures += 1
            continue
        got = {f: checksum(REPO / OUT / f) for f in files}
        if args.update:
            expected.update(got)
            print(f"recorded {name}")
            continue
        changed = [f for f in files if expected.get(f) != got[f]]
        failures += bool(changed)
        print(f"FAIL {name}: results differ: {', '.join(changed)}" if changed else f"ok   {name}")
    if args.update:
        GOLDEN.write_text(json.dumps(expected, indent=2, sort_keys=True) + "\n")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
