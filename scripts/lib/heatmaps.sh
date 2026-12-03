#!/usr/bin/env bash
# draw_heatmaps <motif_output.txt> <plot_dir>
# Plots are derived art: a failure here never fails the run.
draw_heatmaps() {
    if ! python3 -c "import matplotlib, pandas" >/dev/null 2>&1; then
        echo "   matplotlib / pandas not installed — skipping heatmaps. motif_output.txt is unaffected."
    elif ! python3 scripts/plotting/heatmaps.py "$1" "$2"; then
        echo "   heatmap rendering failed — motif_output.txt is unaffected."
    fi
}
