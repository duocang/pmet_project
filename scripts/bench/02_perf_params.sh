#!/bin/bash
# ==============================================================================
# Pipeline 02: PMET parameter sweep on promoters
# ==============================================================================
# For every (promoter length, maxk, topn): build the homotypic index with
# run_homotypic.py, then pair every gene list against it with pair_only.sh.
#
#   <res>/index/                      current combination's index (reused path)
#   <res>/{task}_LEN..._K..._N.../    motif_output.txt and plots
#   <res>/logs/
#
# Override the grid from the environment, e.g.
#   LENGTHS="500" MAXKS="5" TASKS="salt_top300" bash scripts/bench/02_perf_params.sh
# ==============================================================================

set -euo pipefail

script_dir=$(cd -- "$(dirname "$0")/../.." && pwd)
cd "$script_dir"
source scripts/lib/print_colors.sh
source scripts/lib/timer.sh

genome=${GENOME:-data/reference/TAIR10.fasta}
anno=${ANNO:-data/reference/TAIR10.gff3}
meme=${MEME:-data/motifs/Franco-Zorrilla_et_al_2014.meme}
overlap=AllowOverlap
utr=No
gff3id="gene_id="
fimothresh=0.05
icthresh=4
threads=${THREADS:-8}

read -r -a tasks   <<< "${TASKS:-genes_cell_type_treatment salt_top300 heat_top300}"
read -r -a lengths <<< "${LENGTHS:-50 200 500 1000 1500 2500 5000}"
read -r -a maxks   <<< "${MAXKS:-1 2 3 4 5 6 7 8 9}"
read -r -a topns   <<< "${TOPNS:-5000}"

res_dir=${RES_DIR:-results/02_perf_params}
index="$res_dir/index"
mkdir -p "$res_dir/logs"

for f in "$genome" "$anno" "$meme" build/indexing_fimo_fused build/pairing_parallel; do
    [[ -f "$f" ]] || { print_red "Required input not found: $f"; exit 1; }
done

gff3_chr=$(awk -F'\t' '!/^#/ && NF>=9 {print $1; exit}' "$anno")
fasta_chr=$(grep -m1 '^>' "$genome" | sed 's/^>//' | awk '{print $1}')
if [[ "$gff3_chr" != "$fasta_chr" ]]; then
    print_red "Chromosome name mismatch: GFF3 uses '$gff3_chr' but FASTA uses '$fasta_chr'."
    exit 1
fi

grand_start=$SECONDS
total=$(( ${#tasks[@]} * ${#lengths[@]} * ${#maxks[@]} * ${#topns[@]} ))
i=0

for plen in "${lengths[@]}"; do
    for k in "${maxks[@]}"; do
        for n in "${topns[@]}"; do
            combo="LEN${plen}_K${k}_N${n}"
            print_green "\nIndex: $combo"
            rm -rf "$index"
            python3 scripts/indexing/run_homotypic.py \
                --genome "$genome" --anno "$anno" --meme "$meme" \
                --output-dir "$index" --length "$plen" --gap 0 \
                --maxk "$k" --topn "$n" --fimothresh "$fimothresh" \
                --overlap "$overlap" --utr "$utr" --gff3-id-key "$gff3id" \
                --threads "$threads" > "$res_dir/logs/index_$combo.log" 2>&1
            for task in "${tasks[@]}"; do
                i=$((i + 1))
                print_fluorescent_yellow "    [$i/$total] $task $combo"
                bash scripts/workflows/pair_only.sh -d "$index" -g "data/genes/$task.txt" \
                    -o "$res_dir/${task}_$combo" -i "$icthresh" -t "$threads" \
                    > "$res_dir/logs/${task}_$combo.log" 2>&1
            done
        done
    done
done
rm -rf "$index"

print_green "\nDone."
print_elapsed_time "$grand_start"
