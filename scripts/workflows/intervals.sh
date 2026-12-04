#!/usr/bin/env bash
# Motif-pair enrichment on arbitrary intervals (ATAC / ChIP peaks, ...).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: intervals.sh [options]

  -s <file>   interval sequences, FASTA or .gz  [data/demos/intervals/indexing/intervals.fa]
  -m <file>   MEME motif library        [data/demos/intervals/indexing/motif_more.meme]
  -g <file>   interval list, "interval" or "cluster<TAB>interval" per line
                                        [data/demos/intervals/indexing/peaks.txt]
  -k <int>    max hits per interval     [5]
  -n <int>    intervals kept per motif, at most a fifth of them all  [5000]
  -f <num>    FIMO p-value threshold    [0.05]
  -c <int>    information content threshold  [4]
  -t <int>    threads                   [4]
  -o <dir>    index output              [results/cli/intervals/indexing]
  -x <dir>    pairing output            [results/cli/intervals/pairing]
  -h          help
EOF
}

fasta=data/demos/intervals/indexing/intervals.fa
meme=data/demos/intervals/indexing/motif_more.meme
genes=data/demos/intervals/indexing/peaks.txt
maxk=5 topn=5000 fimo=0.05 ic=4 threads=4
index=results/cli/intervals/indexing
out=results/cli/intervals/pairing

while getopts ':s:m:g:k:n:f:c:t:o:x:h' opt; do
    case $opt in
        s) fasta=$OPTARG ;; m) meme=$OPTARG ;; g) genes=$OPTARG ;; k) maxk=$OPTARG ;;
        n) topn=$OPTARG ;; f) fimo=$OPTARG ;; c) ic=$OPTARG ;; t) threads=$OPTARG ;;
        o) index=$OPTARG ;; x) out=$OPTARG ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"
[[ -n $index && -n $out ]] || die "-o and -x must not be empty"

need_file "$fasta" "interval FASTA"
need_file "$meme" "motif library"
need_file "$genes" "interval list"
need_unpacked "$meme" "$genes"
# Only by name: the web application unpacks uploads itself, up to a size limit.
[[ $fasta == *.gz ]] || need_unpacked "$fasta"
need_cmd fasta-get-markov python3
need_bin pmet_index pmet_pairing

label="Interval indexing (motif scan)"
stage indexing 1 3 "$label"
fresh_dir "$index"
fresh_dir "$out"
mkdir -p "$index/fimohits"

tmp=$(mktemp -d)
trap 'rm -rf "${tmp:?}"' EXIT
# Motif ids must match IC.txt, which is upper-cased.
awk '/^MOTIF/ { $0 = toupper($0) } { print }' "$meme" > "$tmp/motifs.meme"

python3 scripts/indexing/interval_lengths.py "$fasta" "$tmp/intervals.fa" "$index/promoter_lengths.txt"
cut -f1 "$index/promoter_lengths.txt" > "$index/universe.txt"

# Keeping every interval for every motif leaves nothing to enrich: the pairing
# test needs a background without the motif. A fifth is about what -n 5000 is
# to a plant genome's promoters.
total=$(($(wc -l < "$index/universe.txt")))
most=$((total < 5 ? 1 : total / 5))
if (( topn > most )); then
    log "-n $topn lowered to $most, a fifth of $total intervals"
    topn=$most
fi

fasta-get-markov "$tmp/intervals.fa" > "$index/genome.bg"
python3 scripts/indexing/calculate_ic_from_meme.py "$meme" "$index/IC.txt"

monitor=$(start_fimo_monitor "$index/fimohits" "$(count_motifs "$meme")" indexing 1 3 "$label")
OMP_NUM_THREADS=$threads build/pmet_index \
    --no-qvalue --text --verbosity 1 --thresh "$fimo" --topn "$topn" --topk "$maxk" \
    --bgfile "$index/genome.bg" --oc "$index" \
    "$tmp/motifs.meme" "$tmp/intervals.fa" "$index/promoter_lengths.txt"
stop_fimo_monitor "$monitor"
[[ -n $(ls "$index/fimohits") ]] || die "no motif has a hit at -f $fimo"
rm -rf "${index:?}/memefiles"
python3 scripts/indexing/check_homotypic_contract.py "$index" || die "index failed validation"

stage heterotypic 2 3 "Heterotypic pairing"
run_pairing "$index" "$genes" "$out" "$ic" "$threads"

stage heatmaps 3 3 "Generating heatmaps"
finish_pairing intervals "$index" "$out" \
    max_match="$maxk" interval_num="$topn" fimo_threshold="$fimo" ic_threshold="$ic" \
    input:intervals="$fasta" input:motifs="$meme" input:genes="$genes"
clear_progress
