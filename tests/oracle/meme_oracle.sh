#!/usr/bin/env bash
# Standard answer: MEME Suite's own fimo + the corrected C++ scorer.
#
#   meme_oracle.sh <motifs.meme> <seqs.fa> <lengths.txt> <bg> <outdir>
#   env: FIMO (default: fimo on PATH), THRESH=0.05 TOPK=5 TOPN=5000 JOBS=8
#
# One motif at a time so that fimo's text output (hundreds of MB per motif at
# thresh 0.05) never accumulates on disk.
set -euo pipefail

[[ $# -eq 5 ]] || { sed -n '2,9p' "$0"; exit 2; }
meme=$1 fasta=$2 lengths=$3 bg=$4 out=$5
here=$(cd "$(dirname "$0")" && pwd)
export FIMO=${FIMO:-fimo} THRESH=${THRESH:-0.05} TOPK=${TOPK:-5} TOPN=${TOPN:-5000}
JOBS=${JOBS:-8}

command -v "$FIMO" >/dev/null || { echo "error: fimo not found (set FIMO=)" >&2; exit 1; }
mkdir -p "$out/fimohits" "$out/.work"
export SCORER=$out/.work/pmetindex
"${CXX:-c++}" -std=c++17 -O3 -ffp-contract=off "$here/pmetindex_cpp/pmetindex.cpp" -o "$SCORER"

one() {
  local motif=$1 meme=$2 fasta=$3 lengths=$4 bg=$5 out=$6
  local work=$out/.work/$motif
  mkdir -p "$work"
  "$FIMO" --text --no-qvalue --skip-matched-sequence --thresh "$THRESH" --verbosity 1 \
    --bfile "$bg" --motif "$motif" "$meme" "$fasta" > "$work/hits.tsv" 2> "$work/fimo.log"
  "$SCORER" -f "$work/hits.tsv" -p "$lengths" -o "$work" -k "$TOPK" -n "$TOPN"
  rm -f "$work/hits.tsv"
  mv "$work"/fimohits/*.txt "$out/fimohits/" 2>/dev/null || true
}
export -f one

awk '$1 == "MOTIF" {print $2}' "$meme" > "$out/.work/motifs.txt"
xargs -P "$JOBS" -I{} bash -c 'one "$@"' _ {} "$meme" "$fasta" "$lengths" "$bg" "$out" < "$out/.work/motifs.txt"

: > "$out/binomial_thresholds.txt"
while read -r motif; do
  f=$out/.work/$motif/binomial_thresholds.txt
  [[ -s $f ]] && cat "$f" >> "$out/binomial_thresholds.txt"
done < "$out/.work/motifs.txt"
rm -rf "${out:?}/.work"
echo "standard answer: $(wc -l < "$out/binomial_thresholds.txt" | tr -d ' ') motifs in $out"
