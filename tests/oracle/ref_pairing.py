#!/usr/bin/env python3
"""Independent reference implementation of docs/methods/pairing-spec.md.

Naive and standard-library only; the arbiter for the compiled pairing engines.
"""

import argparse
import math
import multiprocessing
import struct
import sys
from pathlib import Path

HEADER = ("Cluster\tMotif 1\tMotif 2\tNumber of genes in cluster with both motifs\t"
          "Total number of genes with both motifs\tNumber of genes in cluster\tRaw p-value\t"
          "Adjusted p-value (BH)\tAdjusted p-value (Bonf)\tAdjusted p-value (Global Bonf)\tGenes\n")


def die(msg):
    sys.exit(f"error: {msg}")


def table(path, what):
    out = {}
    for line in Path(path).read_text().splitlines():
        tok = line.split()
        if not tok:
            continue
        if tok[0] in out:
            die(f"duplicate {what}: {tok[0]}")
        out[tok[0]] = tok[1:]
    return out


SINGLE_STRAND = set()     # motifs of a binary index made with --norc


def read_hits(path):
    data = path.read_bytes()
    if data.startswith(b"PMETBN01"):
        n, pool, name_len, flags = struct.unpack_from("<IIII", data, 8)
        if flags > 1:
            die(f"{path}: flags of a newer format")
        name = data[24:24 + name_len].decode()
        names = data[24 + name_len:24 + name_len + pool]
        if flags:
            SINGLE_STRAND.add(name)
        rows = []
        for off, start, stop, strand, _, pval in struct.iter_unpack("<IIIB3xdd", data[24 + name_len + pool:][:32 * n]):
            gene = names[off:names.index(b"\0", off)].decode()
            rows.append((name, gene, start, stop, chr(strand), pval))
        return rows
    rows = []
    for line in data.decode().splitlines():
        tok = line.split()
        if tok:
            rows.append((tok[0], tok[1], int(tok[2]), int(tok[3]), tok[4], float(tok[6])))
    return rows


def round10(v):
    if v == 0:
        return 0.0
    exponent = math.ceil(9 - math.log10(abs(v)))
    if exponent > 308:
        return v
    z = float("1e%d" % exponent)  # the nearest double; the platform pow may miss it
    return math.copysign(float(round(z * abs(v))) / z, v)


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
        t = s = pmf(m)
        for i in range(m, n):
            t = t * ((n - i) / (i + 1)) * (p / (1 - p))
            s += t
            if t <= s * 1e-18:
                break
        return min(s, 1.0)
    c = 0.0
    for i in range(m):
        c += pmf(i)
    return max(0.0, 1 - c)


def positions(g, w):
    """Window starts on one strand of gene `g` that the index scanned."""
    windows = lambda n: max(0, n - w + 1)
    everywhere = windows(G["lengths"][g])
    if g not in G["gaps"]:
        return everywhere
    sequence, segments = G["gaps"][g]
    return max(0, everywhere - (windows(sequence) - sum(windows(s) for s in segments)))


def best_score(pvals, sites, strands):
    n = strands * sites
    best, logsum = math.inf, 0.0
    for m, p in enumerate(sorted(pvals), 1):
        logsum += math.log(p)
        gm = round10(math.exp(logsum / m))
        tail = binom_tail(m, n, gm)
        best = min(best, round10(tail))
    return best


def conflict(m1, h1, m2, h2, threshold):
    s1, e1, st1 = h1[:3]
    s2, e2, st2 = h2[:3]
    if e1 < s2 or e2 < s1:
        return False
    if (s1 >= s2 and e1 <= e2) or (s2 >= s1 and e2 <= e1):
        return True

    def side(motif, strand, low_end, o):
        first = (strand == "+") == low_end
        prefix, w = motif["prefix"], motif["w"]
        return prefix[o] if first else prefix[w] - prefix[w - o]

    if s2 > s1:
        o = e1 - s2 + 1
        return min(side(m1, st1, False, o), side(m2, st2, True, o)) > threshold
    o = e2 - s1 + 1
    return min(side(m1, st1, True, o), side(m2, st2, False, o)) > threshold


G = {}


def pairs_of(i):
    motifs, a = G["motifs"], G["args"]
    out = []
    m1 = motifs[i]
    for j in range(i + 1, len(motifs)):
        m2 = motifs[j]
        kept = []
        for g in sorted(m1["hits"].keys() & m2["hits"].keys()):
            h1, h2 = m1["hits"][g], m2["hits"][g]
            length = G["lengths"][g]
            if length < m1["w"] or length < m2["w"]:
                die("promoter shorter than a motif")
            if not positions(g, m1["w"]) or not positions(g, m2["w"]):
                die("a gene has hits but no stretch as long as the motif")
            bad1, bad2 = set(), set()
            for x, p in enumerate(h1):
                for y, q in enumerate(h2):
                    if conflict(m1, p, m2, q, a.i):
                        bad1.add(x)
                        bad2.add(y)
            if len(bad1) == len(h1) or len(bad2) == len(h2):
                continue
            if bad1 or bad2:
                ok = all(
                    not bad or best_score([h[3] for t, h in enumerate(hits) if t not in bad], positions(g, m["w"]), m["strands"])
                    <= m["threshold"] * (1 + 1e-12)
                    for m, hits, bad in ((m1, h1, bad1), (m2, h2, bad2)))
                if not ok:
                    continue
            kept.append(g)
        out.append((i, j, kept))
    return out


def hypergeometric(k, K, n, N, lf):
    if k == 0:
        return 1.0

    def logpmf(x):
        return (lf[K] - lf[x] - lf[K - x]) + (lf[N - K] - lf[n - x] - lf[N - K - n + x]) - (lf[N] - lf[n] - lf[N - n])

    t = s = 1.0
    if k * N > K * n:
        for x in range(k, min(n, K)):
            t = t * float((K - x) * (n - x)) / float((x + 1) * (N - K - n + x + 1))
            s += t
            if t <= s * 1e-18:
                break
        return min(1.0, math.exp(logpmf(k) + math.log(s)))
    lo = max(0, n + K - N)
    if k <= lo:
        return 1.0
    for x in range(k - 1, lo, -1):
        t = t * float(x * (N - K - n + x)) / float((K - x + 1) * (n - x + 1))
        s += t
        if t <= s * 1e-18:
            break
    return max(0.0, 1 - math.exp(logpmf(k - 1) + math.log(s)))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("-d", default=".")
    p.add_argument("-g", default="input.txt")
    p.add_argument("-i", type=float, default=4.0)
    p.add_argument("-t", type=int, default=multiprocessing.cpu_count())
    p.add_argument("-p", default="promoter_lengths.txt")
    p.add_argument("-b", default="binomial_thresholds.txt")
    p.add_argument("-c", default="IC.txt")
    p.add_argument("-f", default="fimohits/")
    p.add_argument("-o", default="./")
    a = p.parse_args()
    root = Path(a.d)

    raw_lengths = table(root / a.p, "gene")
    genes = sorted(raw_lengths, key=str.encode)
    gene_id = {g: i for i, g in enumerate(genes)}
    lengths = [int(raw_lengths[g][0]) for g in genes]
    thresholds = {m: float(v[0]) for m, v in table(root / a.b, "threshold").items()}
    ic = {m: [float(x) for x in v] for m, v in table(root / a.c, "IC row").items()}
    clusters = {}
    for line in Path(a.g).read_text().splitlines():
        tok = line.split()
        if tok:
            if len(tok) < 2 or tok[1] not in gene_id:
                die(f"bad gene list line: {line}")
            clusters.setdefault(tok[0], set()).add(gene_id[tok[1]])

    files = sorted((f for f in (root / a.f).iterdir() if not f.name.startswith(".")), key=lambda f: f.name[:-4].encode())
    motifs = []
    for f in files:
        rows = read_hits(f)
        if not rows:
            die(f"no hits in {f}")
        name, w = rows[0][0], rows[0][3] - rows[0][2] + 1
        hits = {}
        for _, gene, start, stop, strand, pval in rows:
            hits.setdefault(gene_id[gene], []).append((start, stop, strand, pval))
        prefix = [0.0]
        for v in ic[name]:
            prefix.append(prefix[-1] + v)
        if len(ic[name]) != w:
            die(f"IC length mismatch for {name}")
        motifs.append({"name": name, "w": w, "hits": hits, "prefix": prefix, "threshold": thresholds[name],
                       "strands": 1 if name in SINGLE_STRAND else 2})

    gaps = {}
    if (root / "segments.txt").exists():        # only indexes of sequences with ambiguous bases
        for line in (root / "segments.txt").read_text().splitlines():
            name, sequence, listed = line.split()
            gaps[gene_id[name]] = (int(sequence), [int(s) for s in listed.split(",")])
    G.update(args=a, motifs=motifs, lengths=lengths, gaps=gaps)
    with multiprocessing.get_context("fork").Pool(a.t) as pool:
        results = [r for chunk in pool.map(pairs_of, range(len(motifs)), chunksize=1) for r in chunk]

    N = len(genes)
    lf, s, c = [0.0], 0.0, 0.0
    for i in range(1, N + 1):
        y = math.log(i) - c
        t = s + y
        c = (t - s) - y
        s = t
        lf.append(s)

    total_pairs = len(motifs) * (len(motifs) - 1) // 2
    lines = [HEADER]
    for cluster in sorted(clusters, key=str.encode):
        members = clusters[cluster]
        n = len(members)
        rows = []
        for i, j, kept in results:
            both = [g for g in kept if g in members]
            rows.append([motifs[i]["name"], motifs[j]["name"], both, len(kept),
                         hypergeometric(len(both), len(kept), n, N, lf), 1.0])
        previous = math.inf
        for rank, idx in enumerate(sorted(range(len(rows)), key=lambda t: -rows[t][4])):
            adj = rows[idx][4] * (total_pairs / (total_pairs - rank))
            previous = min(previous, adj)
            rows[idx][5] = previous
        rows.sort(key=lambda r: (r[0].encode(), r[1].encode()))
        for m1, m2, both, K, pval, bh in rows:
            lines.append("%s\t%s\t%s\t%d\t%d\t%d\t%.10e\t%.10e\t%.10e\t%.10e\t%s\n" % (
                cluster, m1, m2, len(both), K, n, pval, bh, min(pval * total_pairs, 1.0),
                min(pval * (len(clusters) * total_pairs), 1.0), "".join(genes[g] + ";" for g in both)))
    out = Path(a.o)
    out.mkdir(parents=True, exist_ok=True)
    (out / "temp_results.txt").write_text("".join(lines))


if __name__ == "__main__":
    main()
