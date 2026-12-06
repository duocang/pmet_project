#!/usr/bin/env python3
"""Independent reference implementation of docs/methods/indexing-spec.md.

Deliberately naive and standard-library only: it is the arbiter the compiled
indexers are compared against, so it favours obviousness over speed. Run it on
a subset of promoters (see tests/oracle/subset.py).
"""

import argparse
import math
import multiprocessing
import struct
import sys
from pathlib import Path

BASES = "ACGT"
LOG2_MEME = 1.44269504
LN10_MEME = 2.30258509299405
RANGE = 1000


def die(msg):
    sys.exit(f"error: {msg}")


def read_meme(path):
    motifs, cur, lines = [], None, Path(path).read_text().splitlines()
    i = 0
    while i < len(lines):
        tok = lines[i].split()
        if tok[:1] == ["ALPHABET"] and "=" not in lines[i]:
            # An alphabet definition: the engine checks its core symbols.
            while i < len(lines) and lines[i].split() != ["END", "ALPHABET"]:
                i += 1
            i += 1
            continue
        if lines[i].startswith("ALPHABET") and "ACGT" not in lines[i]:
            die("only the DNA alphabet is supported")
        if tok[:1] == ["MOTIF"]:
            cur = {"id": tok[1], "matrix": None}
            motifs.append(cur)
        elif lines[i].startswith("letter-probability matrix") and cur:
            fields = {}
            for part in lines[i].split(":", 1)[1].replace("= ", "=").split():
                if "=" in part:
                    k, v = part.split("=", 1)
                    fields[k] = v
            width = int(fields["w"]) if "w" in fields else None
            nsites = float(fields.get("nsites", 0) or 0)
            rows, i = [], i + 1
            while i < len(lines) and (width is None or len(rows) < width):
                vals = lines[i].split()
                if not vals and not rows:
                    i += 1
                    continue
                try:
                    row = [float(v) for v in vals]
                except ValueError:
                    break
                if len(row) != 4:
                    break
                rows.append(row)
                i += 1
            extra = lines[i].split() if i < len(lines) else []
            if width is not None and len(extra) == 4 and all(v.replace(".", "", 1).isdigit() for v in extra):
                die(f"motif {cur['id']}: more rows than w")
            if width is not None and len(rows) != width:
                die(f"motif {cur['id']}: expected {width} rows, got {len(rows)}")
            cur["matrix"], cur["nsites"] = rows, math.floor(nsites) if nsites >= 1 else 20
            continue
        i += 1
    if not motifs or any(m["matrix"] is None or not m["matrix"] for m in motifs):
        die("missing motif matrix")
    ids = [m["id"].upper() for m in motifs]
    if len(ids) != len(set(ids)):
        die("duplicate motif ids")
    if any(i.removeprefix("+").startswith(".") or "/" in i for i in ids):
        die("motif ids may not contain '/' or start with '.'")
    return motifs


def read_background(path, norc=False):
    freq = {}
    for line in Path(path).read_text().splitlines():
        tok = line.split()
        if not tok or tok[0].startswith("#") or len(tok[0]) != 1:
            continue
        freq[tok[0].upper()] = float(tok[1])
    if sorted(freq) != sorted(BASES):
        die("background needs A, C, G and T")
    f = [freq[b] for b in BASES]
    if sum(f) <= 0:
        die("background frequencies are all zero")
    if not norc:
        at, cg = (f[0] + f[3]) / 2.0, (f[1] + f[2]) / 2.0
        f = [at, cg, cg, at]
    total = sum(f) + 4 * 5e-7
    f = [(v + 5e-7) / total for v in f]
    total = sum(f)
    if total != 1.0:
        f = [v / total for v in f]
    return f


def nint(v):
    return math.trunc(v + 0.5) if v >= 0 else math.trunc(v - 0.5)


def round10(v, meme=False):
    if v == 0:
        return 0.0
    lg = math.log(abs(v)) / LN10_MEME if meme else math.log10(abs(v))
    exponent = math.ceil(9 - lg)
    if exponent > 308:
        return v
    z = float("1e%d" % exponent)  # the nearest double; the platform pow may miss it
    scaled = z * abs(v)
    r = float(round(scaled)) / z  # round() is half-even, like rint
    return r if v > 0 else -r


def build_pssm(motif, bg, pseudo):
    sites, logodds = motif["nsites"], []
    for row in motif["matrix"]:
        total = sum(row)
        if abs(total - 1.0) > 1e-5:
            row = [v / total for v in row]
        q = [(row[a] * sites + pseudo * bg[a]) / (sites + pseudo) for a in range(4)]
        logodds.append([math.log(q[a] / bg[a]) * LOG2_MEME if q[a] > 0 else 1e-300 for a in range(4)])
    lo = min(map(min, logodds))
    hi = max(map(max, logodds))
    if hi == lo:
        lo = hi - 1
    offset = math.floor(lo)
    scale = math.floor(RANGE / (hi - offset))
    s = [[nint((x - offset) * scale) for x in row] for row in logodds]

    pdf, top = [1.0], 0
    for row in s:
        new = [0.0] * (top + RANGE + 1)
        for a in range(4):
            sa, b = row[a], bg[a]
            for k, old in enumerate(pdf):
                if old != 0:
                    new[k + sa] += old * b
        pdf, top = new, top + RANGE
    pv = pdf[:]
    for k in range(len(pv) - 2, -1, -1):
        pv[k] = min(1.0, pv[k] + pv[k + 1])
    rc = [[s[len(s) - 1 - i][3 - a] for a in range(4)] for i in range(len(s))]
    return s, rc, offset, scale, pv


def cutoff_score(pv, thresh):
    """Smallest scaled score whose rounded p-value passes (pv is non-increasing)."""
    lo, hi = 0, len(pv)
    while lo < hi:
        mid = (lo + hi) // 2
        if round10(pv[mid], meme=True) <= thresh:
            hi = mid
        else:
            lo = mid + 1
    return lo


def scan(seq, pssm, thresh, norc):
    s, rc, offset, scale, pv = pssm
    w, hits = len(s), []
    cut = cutoff_score(pv, thresh)
    strands = [("+", s)] if norc else [("+", s), ("-", rc)]
    for p in range(len(seq) - w + 1):
        win = seq[p:p + w]
        if -1 in win:
            continue
        for strand, m in strands:
            total = 0
            for i in range(w):
                total += m[i][win[i]]
            if total >= cut:
                hits.append((round10(pv[total], meme=True), p + 1, strand,
                             round10(total / scale + w * offset, meme=True), p + w))
    return hits


def ln_choose(n, i):
    acc = 0.0
    for j in range(1, i + 1):
        acc += math.log((n - i + j) / j)
    return acc


def binom_tail(m, n, p):
    if p >= 1:
        return 1.0
    if p <= 0 or m > n:
        return 0.0

    def pmf(i):
        return math.exp(ln_choose(n, i) + i * math.log(p) + (n - i) * math.log1p(-p))

    if m > n * p:
        t = total = pmf(m)
        for i in range(m, n):
            t = t * ((n - i) / (i + 1)) * (p / (1 - p))
            total += t
            if t <= total * 1e-18:
                break
        return min(total, 1.0)
    cdf = 0.0
    for i in range(m):
        cdf += pmf(i)
    return max(0.0, 1 - cdf)


def segments(seq):
    """Lengths of the stretches of `seq` without an ambiguous base (-1)."""
    out, run = [], 0
    for code in seq:
        if code == -1:
            if run:
                out.append(run)
            run = 0
        else:
            run += 1
    if run:
        out.append(run)
    return out


def positions(seq, listed, w):
    """Window starts on one strand that a scan can score: those of the listed
    length, less the windows of the sequence over an ambiguous base."""
    windows = lambda n: max(0, n - w + 1)
    lost = windows(len(seq)) - sum(windows(s) for s in segments(seq))
    return max(0, windows(listed) - lost)


def best_prefix(hits, k, seq, length, w, norc):
    hits.sort(key=lambda h: (h[0], h[1], h[2] != "+"))
    kept = []
    for h in hits:
        if all(h[4] < q[1] or h[1] > q[4] for q in kept):
            kept.append(h)
            if len(kept) == k:
                break
    n = (1 if norc else 2) * positions(seq, length, w)
    if length < w:
        die("a hit lies on a sequence listed as shorter than the motif")
    best, best_m, logsum = None, 0, 0.0
    for m, h in enumerate(kept, 1):
        logsum += math.log(h[0])
        gm = round10(math.exp(logsum / m))
        tail = binom_tail(m, n, gm)
        tail = round10(tail)
        if best is None or tail < best:
            best, best_m = tail, m
    return best, kept[:best_m]


def read_fasta(path):
    code = {b: i for i, b in enumerate(BASES)}
    code["U"] = code["T"]
    code.update({b.lower(): i for b, i in list(code.items())})
    names, seqs, parts = [], [], None
    for line in Path(path).read_text().splitlines():
        if line.startswith(">"):
            if parts is not None:
                seqs.append([code.get(c, -1) for c in "".join(parts)])
            names.append(line[1:].split()[0])
            parts = []
        elif parts is not None:
            parts.append("".join(line.split()))
    if parts is not None:
        seqs.append([code.get(c, -1) for c in "".join(parts)])
    first = {}
    for name, seq in zip(names, seqs):
        first.setdefault(name, seq)
    if len(first) != len(names):
        print(f"warning: {len(names) - len(first)} duplicate sequence record(s) ignored", file=sys.stderr)
    return list(first.items())


def read_lengths(path):
    out = {}
    for line in Path(path).read_text().splitlines():
        tok = line.split()
        if not tok:
            continue
        if tok[0] in out:
            die(f"duplicate length entry {tok[0]}")
        out[tok[0]] = int(tok[1])
    return out


SHARED = {}


def write_binary(path, motif_id, top, norc):
    """Spec section 6: header, motif name, NUL-terminated name pool, 32-byte hits."""
    pool, records = bytearray(), bytearray()
    count = 0
    for _, raw_name, _, kept in top:
        offset = len(pool)
        pool += raw_name + b"\0"
        for pval, start, strand, score, stop in kept:
            records += struct.pack("<IIIB3xdd", offset, start, stop, ord(strand), score, pval)
            count += 1
    name = motif_id.encode()
    header = b"PMETBN01" + struct.pack("<IIII", count, len(pool), len(name), 1 if norc else 0)
    Path(path).write_bytes(header + name + bytes(pool) + bytes(records))


def run_motif(motif):
    a = SHARED["args"]
    pssm = build_pssm(motif, SHARED["bg"], a.motif_pseudo)
    w, top, raw = len(motif["matrix"]), [], []
    for name, seq in SHARED["seqs"]:
        hits = scan(seq, pssm, a.thresh, a.norc)
        if a.dump_raw:
            raw += [(name, h[1], h[4], h[2], h[3], h[0]) for h in hits]
        if hits:
            score, kept = best_prefix(hits, a.topk, seq, SHARED["lengths"][name], w, a.norc)
            top.append((score, name.encode(), name, kept))
    top.sort(key=lambda t: (t[0], t[1]))
    if len(top) > a.topn:       # sequences tied with the last one kept stay too
        cut = top[a.topn - 1][0]
        top = [t for t in top if t[0] <= cut]
    return motif["id"], top, raw


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("meme")
    p.add_argument("fasta")
    p.add_argument("lengths")
    p.add_argument("--bgfile", required=True)
    p.add_argument("--thresh", type=float, default=1e-4)
    p.add_argument("--topk", type=int, default=5)
    p.add_argument("--topn", type=int, default=5000)
    p.add_argument("--motif-pseudo", type=float, default=0.1)
    p.add_argument("--oc", required=True)
    p.add_argument("--norc", action="store_true")
    p.add_argument("--binary", action="store_true", help="write fimohits/*.bin instead of text")
    p.add_argument("--dump-raw", help="directory for every thresholded hit, per motif")
    p.add_argument("--threads", type=int, default=multiprocessing.cpu_count())
    a = p.parse_args()

    motifs = read_meme(a.meme)
    SHARED.update(args=a, bg=read_background(a.bgfile, a.norc), seqs=read_fasta(a.fasta),
                  lengths=read_lengths(a.lengths))
    missing = [n for n, _ in SHARED["seqs"] if n not in SHARED["lengths"]]
    if missing:
        die(f"no length for sequence {missing[0]}")
    short = [n for n, s in SHARED["seqs"] if SHARED["lengths"][n] < len(s)]
    if short:
        die(f"sequence {short[0]} is listed as shorter than it is")

    out = Path(a.oc)
    (out / "fimohits").mkdir(parents=True, exist_ok=True)
    if a.dump_raw:
        Path(a.dump_raw).mkdir(parents=True, exist_ok=True)
    ctx = multiprocessing.get_context("fork")
    thresholds = []
    with ctx.Pool(a.threads) as pool:
        for mid, top, raw in pool.imap(run_motif, motifs):
            stem = mid.upper().removeprefix("+")
            if a.dump_raw:
                with open(Path(a.dump_raw) / f"{stem}.tsv", "w") as fh:
                    for name, start, stop, strand, score, pval in raw:
                        fh.write(f"{name}\t{start}\t{stop}\t{strand}\t{score:.10e}\t{pval:.10e}\n")
            if not top:
                print(f"warning: motif {mid} has no hits", file=sys.stderr)
                continue
            if a.binary:
                write_binary(out / "fimohits" / f"{stem}.bin", mid, top, a.norc)
            else:
                with open(out / "fimohits" / f"{stem}.txt", "w") as fh:
                    for _, _, name, kept in top:
                        for pval, start, strand, score, stop in kept:
                            fh.write(f"{mid}\t{name}\t{start}\t{stop}\t{strand}\t{score:.10e}\t{pval:.10e}\n")
            thresholds.append(f"{mid}\t{top[-1][0]:.15e}\n")
    # Sequences with ambiguous bases and something to scan; no table without any.
    table = [f"{name}\t{len(seq)}\t{','.join(map(str, segments(seq)))}\n"
             for name, seq in SHARED["seqs"] if segments(seq) not in ([], [len(seq)])]
    (out / "segments.txt").unlink(missing_ok=True)
    if table:
        (out / "segments.txt").write_text("".join(table))
    (out / "binomial_thresholds.txt").write_text("".join(thresholds))


if __name__ == "__main__":
    main()
