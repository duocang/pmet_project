#!/usr/bin/env python3
"""Bad input must fail loudly. Run against any engine.

  check_errors.py indexer <binary>
  check_errors.py pairing <binary>
"""

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

EDGE = Path(__file__).resolve().parent / "golden" / "edge"
ROOT = Path(__file__).resolve().parents[2]
PAIR_DEMO = ROOT / "data" / "examples" / "index"

failures = 0


def check(name, ok, detail=""):
    global failures
    failures += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {name}" + ("" if ok else f"  {detail[-300:]}"))


def indexer(binary):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)

        def run(meme=EDGE / "motifs.meme", lengths=EDGE / "lengths.txt", out="out", extra=(), bg=EDGE / "bg.txt"):
            (work / out / "fimohits").mkdir(parents=True, exist_ok=True)
            cmd = [binary, "--verbosity", "1", "--bgfile", bg, "--thresh", "0.01", "--topn", "4",
                   *extra, "--oc", work / out, meme, EDGE / "seqs.fa", lengths]
            return subprocess.run([str(c) for c in cmd], capture_output=True, text=True)

        def variant(name, source, old, new):
            path = work / name
            path.write_text(source.read_text().replace(old, new, 1))
            return path

        check("good input succeeds", run().returncode == 0, run().stderr)
        short = variant("short.txt", EDGE / "lengths.txt", "palindromes\t", "palindromes\t1\nignored\t")
        done = run(lengths=short)
        check("listed length shorter than the sequence", done.returncode != 0, done.stderr)
        check("rejected input leaves the earlier index alone", (work / "out" / "binomial_thresholds.txt").exists())
        hidden = variant("hidden.meme", EDGE / "motifs.meme", "MOTIF PALIN", "MOTIF .PALIN")
        check("motif id starting with a dot", run(meme=hidden).returncode != 0)
        check("unknown option", run(extra=["--nonsense"]).returncode != 0)
        check("non-numeric --topn", run(extra=["--topn", "many"]).returncode != 0)
        run()
        unwritable = variant("long.meme", EDGE / "motifs.meme", "MOTIF ROUNDED", "MOTIF " + "R" * 300)
        done = run(meme=unwritable)
        check("a rerun that fails midway leaves no thresholds",
              done.returncode != 0 and not (work / "out" / "binomial_thresholds.txt").exists(), done.stderr)
        rows = variant("rows.meme", EDGE / "motifs.meme", "w= 16", "w= 14")
        check("more matrix rows than w=", run(meme=rows).returncode != 0)
        infinite = variant("inf.meme", EDGE / "motifs.meme", "nsites= 20", "nsites= inf")
        check("infinite nsites", run(meme=infinite).returncode != 0)
        (work / "zero.bg").write_text("A 0\nC 0\nG 0\nT 0\n")
        check("background frequencies that are all zero", run(bg=work / "zero.bg", out="zero").returncode != 0)


def pairing(binary):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        index = work / "index"
        shutil.copytree(PAIR_DEMO, index)
        known = {ln.split()[0] for ln in (index / "promoter_lengths.txt").read_text().splitlines() if ln.split()}
        rows = [ln.split() for ln in (PAIR_DEMO.parent / "genes.txt").read_text().splitlines() if ln.split()]
        genes = [g for _, g in rows if g in known]
        (work / "genes.txt").write_text("".join(f"A {g}\n" for g in genes[:40]) + "".join(f"a {g}\n" for g in genes[40:80])
                                        + "".join(f"{'x' * 250} {g}\n" for g in genes[:20]))

        def run(directory=index, genes_file=work / "genes.txt", extra=(), out="out"):
            (work / out).mkdir(exist_ok=True)
            cmd = [binary, "-d", directory, "-g", genes_file, "-t", "3", "-o", f"{work / out}/", *extra]
            done = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, timeout=120)
            return done, work / out / "temp_results.txt"

        done, result = run()
        clusters = {ln.split("\t")[0] for ln in result.read_text().splitlines()[1:]} if result.exists() else set()
        check("clusters differing by case, or very long, are all written",
              done.returncode == 0 and len(clusters) == 3, done.stderr)
        for name, extra in [("-i nan", ["-i", "nan"]), ("-t 0", ["-t", "0"]), ("unknown option", ["-q", "1"])]:
            done, result = run(extra=extra, out="bad")
            check(name, done.returncode != 0, done.stderr)

        def broken(label, edit):
            copy = work / label.replace(" ", "_")
            shutil.copytree(index, copy)
            edit(copy)
            run(out=copy.name + "_out")  # leaves nothing behind to be mistaken for a result
            done, result = run(directory=copy, out=copy.name + "_out")
            check(label, done.returncode != 0 and not result.exists(), done.stderr)

        broken("segment table naming an unknown gene", lambda d: (d / "segments.txt").write_text("nobody\t10\t4,4\n"))

        forward = work / "forward"
        shutil.copytree(index, forward)
        for f in (forward / "fimohits").iterdir():
            f.write_text("".join(ln + "\n" for ln in f.read_text().splitlines() if ln.split()[4] == "+"))
        done, result = run(directory=forward, out="forward_out")
        check("an index with forward hits only runs with a warning",
              done.returncode == 0 and "--norc" in done.stderr, done.stderr)
        done, result = run()
        check("no such warning for a two-strand index", "--norc" not in done.stderr, done.stderr)

        hits = sorted(p.name for p in (index / "fimohits").iterdir())[0]
        broken("NUL byte in a hit file", lambda d: (d / "fimohits" / hits).write_bytes(
            (d / "fimohits" / hits).read_bytes().replace(b"\n", b"\n\0", 1)))
        broken("empty hit file", lambda d: (d / "fimohits" / hits).write_bytes(b""))
        broken("truncated binary hit file", lambda d: (d / "fimohits" / hits).write_bytes(b"PMETBN01\xff\xff\xff\xff"))
        broken("promoter shorter than its hits", lambda d: (d / "promoter_lengths.txt").write_text(
            "".join(f"{ln.split()[0]} 2\n" for ln in (d / "promoter_lengths.txt").read_text().splitlines() if ln.split())))
        broken("missing IC file", lambda d: (d / "IC.txt").unlink())
        broken("a single motif leaves no pair to test",
               lambda d: [f.unlink() for f in sorted((d / "fimohits").iterdir())[1:]])


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("kind", choices=["indexer", "pairing"])
    p.add_argument("binary")
    a = p.parse_args()
    binary = Path(a.binary).resolve()
    if a.kind == "indexer":
        indexer(binary)
    else:
        pairing(binary)
    print(f"{failures} failure(s)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
