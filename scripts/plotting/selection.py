"""Which motifs and cells the static heatmaps show.

Kept free of plotting code so it can be compared cell by cell with recorded
reference results (tests/unit/fixtures/heatmap/). The web viewer implements
the same rules in apps/pmet_frontend/app/visualize/page.tsx.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd

P_COLUMN = "Adjusted p-value (Bonf)"
_COLUMNS = {
    "Cluster": "cluster",
    "Motif 1": "motif1",
    "Motif 2": "motif2",
    "Number of genes in cluster with both motifs": "gene_num",
    P_COLUMN: "p_adj",
    "Genes": "genes",
}
OVERLAPPED = "Overlapped"
P_LIMIT = 0.05
GENE_PORTION = 0.05
# Adjusted p-values can underflow to 0, which has no logarithm.
P_FLOOR = 1e-300


def read_results(path) -> pd.DataFrame:
    """Rows of motif_output.txt, least significant first."""
    frame = pd.read_csv(
        path, sep="\t", usecols=list(_COLUMNS), quoting=3, keep_default_na=False,
        dtype={"Cluster": str, "Motif 1": str, "Motif 2": str, "Genes": str},
    ).rename(columns=_COLUMNS)
    return frame.sort_values("p_adj", ascending=False, kind="stable")


def _genes_per_cluster(frame: pd.DataFrame) -> dict[str, int]:
    counts = {}
    for cluster, column in frame.groupby("cluster", sort=True)["genes"]:
        seen: set[str] = set()
        for text in column:
            if text:
                seen.update(text.split(";"))
        seen.discard("")
        counts[cluster] = len(seen)
    return counts


def filter_results(frame: pd.DataFrame) -> pd.DataFrame:
    """Significant pairs shared by more than 5% of their cluster's genes."""
    sizes = _genes_per_cluster(frame)
    needed = frame["cluster"].map(sizes).astype(float) * GENE_PORTION
    kept = frame[(frame["p_adj"] <= P_LIMIT) & (frame["gene_num"] > needed)]
    return kept[["cluster", "motif1", "motif2", "gene_num", "p_adj"]]


@dataclass
class Selection:
    pairs: dict[str, pd.DataFrame]  # cluster -> its filtered rows
    motifs: dict[str, list[str]]    # cluster -> chosen motifs, best first

    @property
    def axis(self) -> list[str]:
        return sorted({m for chosen in self.motifs.values() for m in chosen})


def _scores(rows: pd.DataFrame) -> list[tuple[str, float]]:
    """Motifs by summed -log10(p) over the pairs containing them."""
    weight = -np.log10(np.maximum(rows["p_adj"].to_numpy(float), P_FLOOR))
    totals: dict[str, float] = {}
    for column in ("motif1", "motif2"):
        for motif, value in zip(rows[column], weight.tolist()):
            totals[motif] = totals.get(motif, 0.0) + value
    return sorted(totals.items(), key=lambda item: (-item[1], item[0]))


def select(filtered: pd.DataFrame, max_motifs: int = 30, unique_pairs: bool = False) -> Selection | None:
    """None when nothing is left to draw."""
    rows = filtered
    if unique_pairs:
        rows = rows[~rows.duplicated(["motif1", "motif2"], keep=False)]
    if rows.empty:
        return None
    pairs = {cluster: group for cluster, group in rows.groupby("cluster", sort=True)}
    scores = {cluster: _scores(group) for cluster, group in pairs.items()}

    quota = max(3, max_motifs // len(pairs))
    motifs = {c: [m for m, _ in ranked[:quota]] for c, ranked in scores.items()}

    union = {m for chosen in motifs.values() for m in chosen}
    if len(union) > max_motifs:
        # Motifs seen in more clusters first: they make panels comparable.
        overall: dict[str, list[float]] = {}
        for ranked in scores.values():
            for motif, score in ranked:
                if motif in union:
                    entry = overall.setdefault(motif, [0, 0.0])
                    entry[0] += 1
                    entry[1] += score
        order = sorted(overall, key=lambda m: (-overall[m][0], -overall[m][1], m))
        kept = set(order[:max_motifs])
        motifs = {c: [m for m in chosen if m in kept] for c, chosen in motifs.items()}
    return Selection(pairs, motifs)


def cells(rows: pd.DataFrame, axis: list[str]) -> dict[tuple[str, str], float]:
    """(earlier motif, later motif) in ``axis`` order -> -log10(p).

    Plots put the earlier motif on x, so the lower-left triangle is filled.
    """
    index = {motif: i for i, motif in enumerate(axis)}
    out = {}
    for first, second, p in zip(rows["motif1"], rows["motif2"], rows["p_adj"]):
        i, j = index.get(first), index.get(second)
        if i is None or j is None:
            continue
        key = (axis[min(i, j)], axis[max(i, j)])
        out[key] = round(-math.log10(max(float(p), P_FLOOR)), 2)
    return out


def merged_cells(selection: Selection) -> dict[tuple[str, str], tuple[str, float]]:
    """All clusters on one grid: motif pair -> (cluster or "Overlapped", value)."""
    axis = selection.axis
    merged: dict[tuple[str, str], tuple[str, float]] = {}
    shared = set()
    for cluster, rows in selection.pairs.items():
        for key, value in cells(rows, axis).items():
            if key in merged:
                shared.add(key)
            merged[key] = (cluster, value)
    if shared:
        strongest = max(value for _, value in merged.values())
        for key in shared:
            merged[key] = (OVERLAPPED, strongest)
    return merged
