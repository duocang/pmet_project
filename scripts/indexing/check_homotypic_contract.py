#!/usr/bin/env python3
"""Validate a homotypic output directory against the contract in
docs/methods/homotypic-contract.md.

Usage:
    python3 scripts/indexing/check_homotypic_contract.py <homotypic_dir>

Exit codes:
    0 - contract holds
    1 - one or more violations (printed to stderr)
    2 - usage error or missing directory

The check is fast (O(N gene IDs) memory) and is intended to run at the end
of every pipeline's homotypic stage. It does not parse the FIMO TSV beyond
column 2 (gene id), and does not attempt to validate p-values numerically;
those are downstream invariants enforced by the binaries.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


REQUIRED_FILES = (
    "promoter_lengths.txt",
    "binomial_thresholds.txt",
    "IC.txt",
    "universe.txt",
)
REQUIRED_DIRS = ("fimohits",)


def fail(violations: list[str], message: str) -> None:
    violations.append(message)


def check_existence(root: Path, violations: list[str]) -> None:
    for f in REQUIRED_FILES:
        path = root / f
        if not path.is_file():
            fail(violations, f"missing required file: {path.relative_to(root)}")
        elif path.stat().st_size == 0:
            fail(violations, f"empty required file: {path.relative_to(root)}")
    for d in REQUIRED_DIRS:
        path = root / d
        if not path.is_dir():
            fail(violations, f"missing required directory: {path.relative_to(root)}/")


def parse_motifs_thresholds(path: Path, violations: list[str]) -> list[str]:
    """Return motifs in file order; check column count and uniqueness."""
    motifs: list[str] = []
    seen: set[str] = set()
    if not path.is_file():
        return motifs
    with path.open() as fh:
        for lineno, line in enumerate(fh, 1):
            line = line.rstrip("\n")
            if not line:
                continue
            cols = line.split("\t")
            if len(cols) < 2:
                fail(
                    violations,
                    f"{path.name}:{lineno}: expected ≥2 tab-separated cols, "
                    f"got {len(cols)}",
                )
                continue
            motif = cols[0]
            if motif in seen:
                fail(violations, f"{path.name}: duplicate motif '{motif}'")
            seen.add(motif)
            motifs.append(motif)
            try:
                float(cols[1])
            except ValueError:
                fail(
                    violations,
                    f"{path.name}:{lineno}: column 2 not a float ({cols[1]!r})",
                )
    return motifs


def parse_motifs_ic(path: Path, violations: list[str]) -> list[str]:
    motifs: list[str] = []
    seen: set[str] = set()
    if not path.is_file():
        return motifs
    with path.open() as fh:
        for lineno, line in enumerate(fh, 1):
            line = line.rstrip("\n")
            if not line:
                continue
            cols = line.split()
            if len(cols) < 2:
                fail(
                    violations,
                    f"{path.name}:{lineno}: expected ≥2 space-separated cols, "
                    f"got {len(cols)}",
                )
                continue
            motif = cols[0]
            if motif in seen:
                fail(violations, f"{path.name}: duplicate motif '{motif}'")
            seen.add(motif)
            motifs.append(motif)
            for i, val in enumerate(cols[1:], 2):
                try:
                    float(val)
                except ValueError:
                    fail(
                        violations,
                        f"{path.name}:{lineno}: column {i} not a float ({val!r})",
                    )
                    break
    return motifs


def parse_universe(path: Path, violations: list[str]) -> set[str]:
    genes: set[str] = set()
    if not path.is_file():
        return genes
    with path.open() as fh:
        seen_count: dict[str, int] = {}
        for lineno, line in enumerate(fh, 1):
            gene = line.strip()
            if not gene:
                continue
            seen_count[gene] = seen_count.get(gene, 0) + 1
            genes.add(gene)
        dups = [g for g, n in seen_count.items() if n > 1]
        if dups:
            fail(
                violations,
                f"{path.name}: {len(dups)} duplicate gene id(s); first: "
                f"{dups[:3]}",
            )
    return genes


def parse_promoter_lengths(
    path: Path, violations: list[str]
) -> set[str]:
    genes: set[str] = set()
    if not path.is_file():
        return genes
    with path.open() as fh:
        for lineno, line in enumerate(fh, 1):
            line = line.rstrip("\n")
            if not line:
                continue
            cols = line.split("\t")
            if len(cols) < 2:
                fail(
                    violations,
                    f"{path.name}:{lineno}: expected ≥2 tab-separated cols, "
                    f"got {len(cols)}",
                )
                continue
            gene = cols[0]
            if gene in genes:
                fail(violations, f"{path.name}: duplicate gene '{gene}'")
            genes.add(gene)
            try:
                length = int(cols[1])
                if length <= 0:
                    fail(
                        violations,
                        f"{path.name}:{lineno}: non-positive length {length}",
                    )
            except ValueError:
                fail(
                    violations,
                    f"{path.name}:{lineno}: column 2 not an int ({cols[1]!r})",
                )
    return genes


def check_segments(path: Path, prom_genes: set[str], violations: list[str]) -> None:
    """The optional table of sequences with ambiguous bases (indexing spec, section 6)."""
    if not path.is_file():
        return
    seen: set[str] = set()
    for lineno, line in enumerate(path.read_text().splitlines(), 1):
        cols = line.split("\t")
        ok = len(cols) == 3 and cols[1].isdigit() and all(s.isdigit() and int(s) > 0 for s in cols[2].split(","))
        if not ok:
            fail(violations, f"{path.name}:{lineno}: expected gene, length and comma-separated segment lengths")
            continue
        gene, length, parts = cols[0], int(cols[1]), [int(s) for s in cols[2].split(",")]
        if gene in seen:
            fail(violations, f"{path.name}: duplicate gene '{gene}'")
        seen.add(gene)
        if gene not in prom_genes:
            fail(violations, f"{path.name}:{lineno}: gene '{gene}' not in promoter_lengths.txt")
        if sum(parts) + len(parts) - 1 > length:
            fail(violations, f"{path.name}:{lineno}: segments are longer than the sequence")


def check_fimohits_motifs(
    fimohits_dir: Path,
    expected_motifs: set[str],
    universe: set[str],
    violations: list[str],
) -> None:
    if not fimohits_dir.is_dir():
        return

    # Upstream pmet_index emits .bin since PMET_project commit 8fa9b66
    # ("perf: add binary SoA fimohits format"); older builds still emit .txt.
    found_files: dict[str, Path] = {}
    for entry in sorted(fimohits_dir.iterdir()):
        if entry.is_file() and entry.suffix in (".txt", ".bin"):
            motif_name = entry.stem
            if motif_name in found_files:
                fail(
                    violations,
                    f"fimohits/: duplicate motif filename {entry.name}",
                )
            found_files[motif_name] = entry

    # pmet_index names a hit file after the motif id in ASCII upper case,
    # without leading '+' (docs/methods/indexing-spec.md, section 6).
    lower_to_upper = {c: c - 32 for c in range(ord("a"), ord("z") + 1)}
    expected_stems = {m.lstrip("+").translate(lower_to_upper) for m in expected_motifs}
    missing = expected_stems - found_files.keys()
    extra = found_files.keys() - expected_stems
    if missing:
        sample = sorted(missing)[:5]
        fail(
            violations,
            f"fimohits/: missing {len(missing)} motif file(s); first: {sample}",
        )
    if extra:
        sample = sorted(extra)[:5]
        fail(
            violations,
            f"fimohits/: {len(extra)} unexpected motif file(s); first: {sample}",
        )

    # Spot-check: gene ids in column 2 of each fimohits file ⊆ universe.
    # Bound the cost: read first 1000 hits per motif. A pipeline regression
    # almost always violates the invariant in the first few rows. Binary
    # fimohits (.bin) cannot be parsed as text — pmet_pair validates the
    # header magic on load, so we only check non-emptiness here.
    for motif, path in found_files.items():
        if path.stat().st_size == 0:
            fail(violations, f"fimohits/{path.name} is empty")
            continue
        if path.suffix == ".bin":
            continue
        with path.open() as fh:
            for lineno, line in enumerate(fh, 1):
                if lineno > 1000:
                    break
                cols = line.rstrip("\n").split("\t")
                if len(cols) < 2:
                    continue
                gene = cols[1]
                if gene and gene not in universe:
                    fail(
                        violations,
                        f"fimohits/{path.name}:{lineno}: gene {gene!r} not "
                        f"in universe.txt",
                    )
                    break


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Validate a homotypic output directory against "
        "docs/methods/homotypic-contract.md."
    )
    parser.add_argument("homotypic_dir", type=Path)
    args = parser.parse_args()

    root = args.homotypic_dir
    if not root.is_dir():
        print(f"error: not a directory: {root}", file=sys.stderr)
        return 2

    violations: list[str] = []

    check_existence(root, violations)

    motifs_thr = parse_motifs_thresholds(root / "binomial_thresholds.txt", violations)
    motifs_ic = parse_motifs_ic(root / "IC.txt", violations)
    universe = parse_universe(root / "universe.txt", violations)
    prom_genes = parse_promoter_lengths(root / "promoter_lengths.txt", violations)

    # A motif without any hit has an IC row but neither a threshold nor a hit file.
    if not set(motifs_thr) <= set(motifs_ic):
        only_thr = sorted(set(motifs_thr) - set(motifs_ic))[:5]
        violations.append(f"motifs in binomial_thresholds.txt but not in IC.txt: {only_thr}")

    if not prom_genes.issubset(universe):
        missing = sorted(prom_genes - universe)[:5]
        violations.append(
            f"promoter_lengths.txt has {len(prom_genes - universe)} gene(s) "
            f"not in universe.txt; first: {missing}"
        )

    check_segments(root / "segments.txt", prom_genes, violations)

    check_fimohits_motifs(
        root / "fimohits", set(motifs_thr), universe, violations
    )

    if violations:
        print(f"FAIL — {len(violations)} contract violation(s):", file=sys.stderr)
        for v in violations:
            print(f"  - {v}", file=sys.stderr)
        return 1

    print(
        f"OK — homotypic contract holds "
        f"({len(motifs_thr)} motifs, {len(universe)} universe genes, "
        f"{len(prom_genes)} genes with promoter lengths)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
