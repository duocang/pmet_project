#!/usr/bin/env python3
"""Draw the static heatmaps and p-value histograms for one pairing result.

    heatmaps.py <motif_output.txt> <plot_dir> [--max-motifs 30] [--max-inches 40]

Writes heatmap.png (one panel per cluster), heatmap_overlap.png and
heatmap_overlap_unique.png (all clusters on one grid, the latter without
pairs found in several clusters) and histogram/padj_{before,after}_filter.png.
A view with nothing significant to show gets an empty "<name>.png.empty"
marker instead.
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap, Normalize, to_rgba  # noqa: E402
from matplotlib.cm import ScalarMappable  # noqa: E402
from matplotlib.patches import Patch  # noqa: E402

import selection as sel  # noqa: E402

CLUSTER_COLORS = ["#ed3333", "#1a94bc", "#40a070", "#fc6315", "#f9a633", "#813c85", "#2f2f35"]
GRADIENTS = [("#fac3c3", "#ed3333"), ("#a2d5f5", "#1a94bc"), ("#baeed3", "#40a070"),
             ("#fda67a", "#fc6315"), ("#f9cb8b", "#f9a633"), ("#bb7fa9", "#8b2671"),
             ("#47484c", "#2f2f35")]
OVERLAP_COLOR = "#000000"
CELL_INCH = 0.18


def figure_size(n_motifs: int, columns: int, rows: int, max_inches: float) -> tuple[float, float]:
    """Keep cells about CELL_INCH wide until the canvas reaches the cap."""
    panel = n_motifs * CELL_INCH + 3.0
    return min(panel * columns + 2.0, max_inches), min(panel * rows + 0.6, max_inches)


def font_size(n_motifs: int, max_inches: float = 40) -> float:
    """About half a cell tall, shrinking with the cells once capped."""
    scale = min(1.0, max_inches / (n_motifs * CELL_INCH + 3.0))
    return min(14.0, max(4.0, CELL_INCH * 72 * 0.55 * scale))


def _grid(axes, axis: list[str], image: np.ndarray, font: float) -> None:
    # One quad per cell: imshow would resample into a float image the size of
    # the whole canvas, which at 320 dpi costs gigabytes.
    n = len(axis)
    edges = np.arange(n + 1) - 0.5
    axes.pcolormesh(edges, edges, image, shading="flat")
    axes.set_aspect("equal")
    axes.set_xlim(-0.5, n - 0.5)
    axes.set_ylim(n - 0.5, -0.5)
    positions = range(n)
    axes.set_xticks(positions, axis, rotation=90, fontsize=font)
    axes.set_yticks(positions, axis, fontsize=font)
    axes.tick_params(length=2)


def _blank(n: int) -> np.ndarray:
    return np.ones((n, n, 4))


def draw_panels(selection: sel.Selection, max_inches: float) -> plt.Figure:
    axis = selection.axis
    index = {motif: i for i, motif in enumerate(axis)}
    values = {c: sel.cells(rows, axis) for c, rows in selection.pairs.items()}
    everything = [v for cells in values.values() for v in cells.values()]
    norm = Normalize(min(everything), max(everything))
    columns, rows = 2, math.ceil(len(values) / 2)
    figure, grid = plt.subplots(rows, columns, squeeze=False, layout="constrained",
                                figsize=figure_size(len(axis), columns, rows, max_inches))
    font = font_size(len(axis), max_inches)
    for number, (axes, (cluster, cells)) in enumerate(zip(grid.flat, values.items())):
        cmap = LinearSegmentedColormap.from_list(cluster, GRADIENTS[number % len(GRADIENTS)])
        image = _blank(len(axis))
        for (a, b), value in cells.items():
            image[index[b], index[a]] = cmap(norm(value))
        _grid(axes, axis, image, font)
        axes.set_title(cluster, fontsize=font * 1.6, loc="left")
        bar = figure.colorbar(ScalarMappable(norm, cmap), ax=axes, shrink=0.6)
        bar.set_label("-log10(p.adj)", fontsize=font)
        bar.ax.tick_params(labelsize=font)
    for axes in list(grid.flat)[len(values):]:
        axes.set_axis_off()
    return figure


def draw_merged(selection: sel.Selection, max_inches: float) -> plt.Figure:
    """One grid: hue says which cluster, opacity how significant."""
    axis = selection.axis
    index = {motif: i for i, motif in enumerate(axis)}
    merged = sel.merged_cells(selection)
    colors = {c: CLUSTER_COLORS[i % len(CLUSTER_COLORS)] for i, c in enumerate(selection.pairs)}
    colors[sel.OVERLAPPED] = OVERLAP_COLOR
    values = [value for _, value in merged.values()]
    low, span = min(values), (max(values) - min(values)) or 1.0
    image = _blank(len(axis))
    for (a, b), (cluster, value) in merged.items():
        alpha = 0.3 + 0.7 * (value - low) / span
        rgb = np.array(to_rgba(colors[cluster]))
        image[index[b], index[a]] = rgb * alpha + (1 - alpha)
        image[index[b], index[a], 3] = 1
    figure, axes = plt.subplots(layout="constrained",
                                figsize=figure_size(len(axis), 1, 1, max_inches))
    font = font_size(len(axis), max_inches)
    _grid(axes, axis, image, font)
    used = [c for c in colors if any(cluster == c for cluster, _ in merged.values())]
    figure.legend(handles=[Patch(color=colors[c], label=c) for c in used],
                  loc="outside upper center", ncols=min(5, len(used)), fontsize=font, frameon=False)
    return figure


def draw_histograms(frame, path: Path) -> None:
    groups = list(frame.groupby("cluster", sort=True)["p_adj"])
    columns = 2 if len(groups) > 1 else 1
    rows = math.ceil(len(groups) / columns)
    figure, grid = plt.subplots(rows, columns, squeeze=False, layout="constrained",
                                figsize=(6, min(2 * rows, 200)))
    for number, (axes, (cluster, values)) in enumerate(zip(grid.flat, groups)):
        axes.hist(values.to_numpy(float), bins=30, alpha=0.6,
                  color=CLUSTER_COLORS[number % len(CLUSTER_COLORS)])
        axes.set_title(cluster, fontsize=9)
        axes.tick_params(labelsize=7)
    for axes in list(grid.flat)[len(groups):]:
        axes.set_axis_off()
    _save(figure, path, dpi=min(300, int(60000 / max(figure.get_size_inches()))))


def _save(figure: plt.Figure, path: Path, dpi: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, dpi=dpi)
    plt.close(figure)


def _mark_empty(path: Path) -> None:
    """Tells the web app this was an empty result rather than a failed render."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.with_name(f"{path.name}.empty").touch()


def render(source: Path, plot_dir: Path, max_motifs: int, max_inches: float, dpi: int) -> int:
    """Draw every view; returns the number of views that failed."""
    frame = sel.read_results(source)
    if frame.empty:
        print("heatmaps: the result table is empty")
        return 0
    failures = 0

    def attempt(name: str, draw) -> None:
        nonlocal failures
        try:
            draw()
        except Exception as error:  # one bad view must not cost the others
            failures += 1
            plt.close("all")
            print(f"heatmaps: {name} failed: {error}", file=sys.stderr)

    attempt("histogram", lambda: draw_histograms(frame, plot_dir / "histogram" / "padj_before_filter.png"))
    views = ("heatmap.png", "heatmap_overlap.png", "heatmap_overlap_unique.png")
    # A rerun must not leave an earlier run's pictures or markers behind.
    for name in (*views, "histogram/padj_after_filter.png"):
        (plot_dir / name).unlink(missing_ok=True)
        (plot_dir / f"{name}.empty").unlink(missing_ok=True)
    filtered = sel.filter_results(frame)
    if filtered.empty:
        print("heatmaps: no motif pair passed the significance filter")
        for name in views:
            _mark_empty(plot_dir / name)
        return failures
    attempt("histogram", lambda: draw_histograms(filtered, plot_dir / "histogram" / "padj_after_filter.png"))

    for name, unique, drawer in (
        ("heatmap.png", False, draw_panels),
        ("heatmap_overlap.png", False, draw_merged),
        ("heatmap_overlap_unique.png", True, draw_merged),
    ):
        selection = sel.select(filtered, max_motifs, unique)
        if selection is None:
            print(f"heatmaps: nothing to draw for {name}")
            _mark_empty(plot_dir / name)
            continue
        attempt(name, lambda: _save(drawer(selection, max_inches), plot_dir / name, dpi))
    return failures


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("motif_output", type=Path)
    parser.add_argument("plot_dir", type=Path)
    parser.add_argument("--max-motifs", type=int, default=30)
    parser.add_argument("--max-inches", type=float, default=40)
    parser.add_argument("--dpi", type=int, default=320)
    args = parser.parse_args()
    return 1 if render(args.motif_output, args.plot_dir, args.max_motifs,
                       args.max_inches, args.dpi) else 0


if __name__ == "__main__":
    sys.exit(main())
