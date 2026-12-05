"""Where two motifs sit in the promoters of the genes of a result.

The pairing engine only reports how many genes have both motifs. The index it read
(``fimohits/<motif>.bin`` or ``.txt``) also holds every hit's position, so the web
pages can draw the motifs on each promoter and compare their spacing with the genome.
"""

from __future__ import annotations

import re
import struct
from bisect import bisect_right
from functools import lru_cache
from pathlib import Path
from typing import Iterable

MOTIF_NAME = re.compile(r"^[A-Za-z0-9_.()+\-]+$")
_HEADER = struct.Struct("<8sIIII")
_RECORD = struct.Struct("<IIIB3xdd")

# Spacing histogram: one bar per BIN bp, from -SPAN to +SPAN.
BIN = 50
SPAN = 1000

Hit = tuple[int, int, str, float]  # start, stop, strand, p-value


def hit_file(index_dir: Path, motif: str) -> Path | None:
    """The hit file of a motif, or None when the name is odd or the motif has no file."""
    if not MOTIF_NAME.match(motif):
        return None
    for suffix in (".bin", ".txt"):
        path = index_dir / "fimohits" / f"{motif}{suffix}"
        if path.is_file():
            return path
    return None


def _read_bin(path: Path) -> dict[str, list[Hit]]:
    data = path.read_bytes()
    magic, count, pool_size, name_len, _ = _HEADER.unpack_from(data, 0)
    if magic != b"PMETBN01":
        raise ValueError(f"{path.name}: not a PMET hit file")
    pool_start = _HEADER.size + name_len
    pool = data[pool_start:pool_start + pool_size]
    hits: dict[str, list[Hit]] = {}
    names: dict[int, str] = {}
    at = pool_start + pool_size
    for _ in range(count):
        offset, start, stop, strand, _score, pvalue = _RECORD.unpack_from(data, at)
        at += _RECORD.size
        gene = names.get(offset)
        if gene is None:
            gene = pool[offset:pool.index(b"\0", offset)].decode()
            names[offset] = gene
        hits.setdefault(gene, []).append((start, stop, chr(strand), pvalue))
    return hits


def _read_txt(path: Path) -> dict[str, list[Hit]]:
    hits: dict[str, list[Hit]] = {}
    with open(path) as handle:
        for line in handle:
            field = line.rstrip("\n").split("\t")
            if len(field) < 7:
                continue
            hits.setdefault(field[1], []).append((int(field[2]), int(field[3]), field[4], float(field[6])))
    return hits


@lru_cache(maxsize=64)
def _hits(path: Path, mtime: int) -> dict[str, list[Hit]]:
    return _read_bin(path) if path.suffix == ".bin" else _read_txt(path)


def hits(path: Path) -> dict[str, list[Hit]]:
    """Every hit of one motif, by gene. Kept while the file is unchanged."""
    return _hits(path, path.stat().st_mtime_ns)


@lru_cache(maxsize=8)
def _lengths(path: Path, mtime: int) -> dict[str, int]:
    out = {}
    with open(path) as handle:
        for line in handle:
            field = line.split()
            if len(field) >= 2 and field[1].isdigit():
                out[field[0]] = int(field[1])
    return out


def promoter_lengths(index_dir: Path) -> dict[str, int]:
    path = index_dir / "promoter_lengths.txt"
    return _lengths(path, path.stat().st_mtime_ns) if path.is_file() else {}


def _centre(hit: Hit) -> float:
    return (hit[0] + hit[1]) / 2


def spacing_histogram(a: dict[str, list[Hit]], b: dict[str, list[Hit]], genes: Iterable[str]) -> tuple[list[float], int]:
    """Where b sits relative to a, over every pair of their hits in these genes.

    Returns the share of pairs in each bin (b upstream of a is negative) and the
    number of pairs counted. Pairs further apart than SPAN are counted but fall
    outside every bin, so the shares of two sets of genes stay comparable.
    """
    edges = [-SPAN + BIN * i for i in range(2 * SPAN // BIN + 1)]
    counts = [0] * (len(edges) - 1)
    total = 0
    for gene in genes:
        for ha in a.get(gene, ()):
            for hb in b.get(gene, ()):
                total += 1
                d = _centre(hb) - _centre(ha)
                if -SPAN <= d < SPAN:
                    counts[bisect_right(edges, d) - 1] += 1
    return [c / total if total else 0.0 for c in counts], total


def sites(index_dir: Path, a: str, b: str, genes: list[str]) -> dict:
    """The hits of motifs a and b in these genes, and their spacing against the genome."""
    path_a, path_b = hit_file(index_dir, a), hit_file(index_dir, b)
    if not path_a or not path_b:
        raise FileNotFoundError(f"{a if not path_a else b}: no hits in this index")
    hits_a, hits_b = hits(path_a), hits(path_b)
    lengths = promoter_lengths(index_dir)
    rows = [
        {
            "gene": gene,
            "length": lengths.get(gene) or max([h[1] for h in hits_a.get(gene, []) + hits_b.get(gene, [])] or [0]),
            "a": [_site(h) for h in hits_a.get(gene, [])],
            "b": [_site(h) for h in hits_b.get(gene, [])],
        }
        for gene in genes
    ]
    near, n_near = spacing_histogram(hits_a, hits_b, genes)
    background_genes = set(hits_a) & set(hits_b)
    far, n_far = spacing_histogram(hits_a, hits_b, background_genes)
    return {
        "a": a,
        "b": b,
        "genes": rows,
        "spacing": {
            "bin": BIN,
            "span": SPAN,
            "genes": near,
            "pairs": n_near,
            "background": far,
            "background_pairs": n_far,
            "background_genes": len(background_genes),
        },
    }


def _site(hit: Hit) -> dict:
    return {"start": hit[0], "stop": hit[1], "strand": hit[2], "p": hit[3]}
