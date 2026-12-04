#!/usr/bin/env python3
"""Hold any pairing engine to the golden results.

  check_pairing.py <pairing binary> [--indexer build/pmet_index_c]
  check_pairing.py --update-from-reference [--indexer ...]

Two inputs built from tracked data: the bundled pairing demo (text hits) and a
promoter subset indexed here (binary hits; the indexer is itself pinned by
check.py). Expected SHA-256 values in golden/pairing.json come only from
ref_pairing.py. Every case runs with one and with four threads.
"""

import argparse
import hashlib
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from check import BACKGROUND, sample

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
MANIFEST = HERE / "golden" / "pairing.json"
PAIR_DEMO = ROOT / "data" / "demos" / "promoters" / "pairing" / "demo"
MEME = ROOT / "data" / "motifs" / "Franco-Zorrilla_et_al_2014.meme"

OPTIONS = {"default": [], "poisson": ["-x", "1"], "minhash": ["-m", "20"], "ic2": ["-i", "2"]}


def information_content(meme, out):
    rows, lines, i, name = [], meme.read_text().split("\n"), 0, None
    while i < len(lines):
        if lines[i].startswith("MOTIF"):
            name = lines[i].split()[1]
        if lines[i].startswith("letter-probability"):
            w = int(re.search(r"w=\s*(\d+)", lines[i]).group(1))
            ic = [2 + sum(v * math.log2(v) for v in map(float, lines[i + 1 + k].split()[:4]) if v) for k in range(w)]
            rows.append(name + " " + " ".join(map(str, ic)))
            i += w
        i += 1
    out.write_text("\n".join(rows) + "\n")


def build_subset_index(work, indexer):
    sub, index = work / "sub", work / "index"
    sample(1500, sub)
    subprocess.run([str(c) for c in [indexer, "--verbosity", "1", "--thresh", "0.05", "--topk", "5", "--topn", "300",
                                     "--bgfile", BACKGROUND, "--oc", index, MEME, sub / "promoters.fa",
                                     sub / "promoter_lengths.txt"]], check=True, capture_output=True)
    (index / "promoter_lengths.txt").write_text((sub / "promoter_lengths.txt").read_text())
    information_content(MEME, index / "IC.txt")
    genes = [ln.split()[0] for ln in (sub / "promoter_lengths.txt").read_text().splitlines()]
    top = next((index / "fimohits").glob("ARR11.bin")).read_bytes()
    pool = int.from_bytes(top[12:16], "little")
    name_length = int.from_bytes(top[16:20], "little")
    enriched = top[24 + name_length:24 + name_length + pool].split(b"\0")[:80]
    rows = [f"third {g}" for g in genes[::3]] + [f"seventh {g}" for g in genes[::7]]
    rows += [f"enriched {g.decode()}" for g in enriched if g] + [f"third {genes[0]}"]  # one duplicate row
    (work / "genes.txt").write_text("\n".join(rows) + "\n")
    return index, work / "genes.txt"


def cases(work, indexer):
    index, genes = build_subset_index(work, indexer)
    # like the workflow, keep only listed genes that the index knows
    known = {ln.split()[0] for ln in (PAIR_DEMO / "promoter_lengths.txt").read_text().splitlines() if ln.split()}
    demo_genes = work / "demo_genes.txt"
    demo_genes.write_text("".join(ln + "\n" for ln in (PAIR_DEMO / "gene.txt").read_text().splitlines()
                                  if ln.split() and ln.split()[1] in known))
    out = {f"demo_{k}": (PAIR_DEMO, demo_genes, v) for k, v in OPTIONS.items()}
    out.update({f"subset_{k}": (index, genes, v) for k, v in OPTIONS.items()})
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("binary", nargs="?")
    p.add_argument("--indexer", default=str(ROOT / "build" / "pmet_index_c"))
    p.add_argument("--update-from-reference", action="store_true")
    a = p.parse_args()
    if not a.binary and not a.update_from_reference:
        p.error("give a pairing binary")

    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        table = cases(work, Path(a.indexer).resolve())
        command = ([sys.executable, HERE / "ref_pairing.py"] if a.update_from_reference
                   else [Path(a.binary).resolve()])
        manifest = {} if a.update_from_reference else json.loads(MANIFEST.read_text())
        for threads in ((4,) if a.update_from_reference else (1, 4)):
            for name, (index, genes, flags) in table.items():
                out = work / f"out_{name}_{threads}"
                out.mkdir()
                cmd = [*command, "-d", index, "-g", genes, "-t", str(threads), "-o", f"{out}/", *flags]
                done = subprocess.run([str(c) for c in cmd], capture_output=True, text=True)
                if done.returncode:
                    raise RuntimeError(f"{name}: {done.stderr[-800:]}")
                got = hashlib.sha256((out / "temp_results.txt").read_bytes()).hexdigest()
                if a.update_from_reference:
                    manifest[name] = got
                    print("pinned", name)
                    continue
                ok = got == manifest[name]
                failures += not ok
                print(f"{'ok  ' if ok else 'FAIL'} {name} threads={threads}")
    if a.update_from_reference:
        MANIFEST.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
        return
    print(f"{failures} failure(s)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
