#!/usr/bin/env bash
# Motif-pair enrichment on arbitrary intervals (ATAC / ChIP peaks, ...).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet intervals [options]

  -s, --sequences <file>  interval sequences, FASTA or .gz  [data/examples/intervals/intervals.fa]
  -m, --motifs <file>     MEME motif library  [data/examples/intervals/motif_more.meme]
  -g, --genes <file>      interval list, "interval" or "cluster<TAB>interval" per line
                          [data/examples/intervals/peaks.txt]
  -k, --max-hits <int>    max hits per interval  [5]
  -n, --top <int>         intervals kept per motif, at most a fifth of them all  [5000]
  -f, --pvalue <num>      p-value threshold of a motif hit  [0.05]
  -c, --ic <int>          information content threshold  [4]
  -t, --threads <int>     threads  [4]
  -o, --output <dir>      results: indexing/ and pairing/  [results/cli/intervals]
  -h, --help              help
EOF
}

fasta=data/examples/intervals/intervals.fa
meme=data/examples/intervals/motif_more.meme
genes=data/examples/intervals/peaks.txt
maxk=5 topn=5000 fimo=0.05 ic=4 threads=4
root=results/cli/intervals

short_options "$@"
set -- ${args[@]+"${args[@]}"}
while getopts ':s:m:g:k:n:f:c:t:o:h' opt; do
    case $opt in
        s) fasta=$OPTARG ;; m) meme=$OPTARG ;; g) genes=$OPTARG ;; k) maxk=$OPTARG ;;
        n) topn=$OPTARG ;; f) fimo=$OPTARG ;; c) ic=$OPTARG ;; t) threads=$OPTARG ;;
        o) root=$OPTARG ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"
[[ -n $root ]] || die "-o must not be empty"
check_numbers "$maxk" "$topn" "$fimo" "$ic" "$threads"
index=$root/indexing out=$root/pairing

need_file "$fasta" "interval FASTA"
need_file "$meme" "motif library"
need_file "$genes" "interval list"
need_unpacked "$meme" "$genes"
need_cmd python3
need_bin pmet_index pmet_pair

tmp=$(mktemp -d)
trap 'rm -rf "${tmp:?}"' EXIT
sequences=$(unpacked "$fasta" "$tmp/unpacked.fa")
need_unpacked "$sequences"

label="Interval indexing (motif scan)"
stage indexing 1 3 "$label"
fresh_dir "$index" "$fasta" "$meme" "$genes"
fresh_dir "$out" "$fasta" "$meme" "$genes"
mkdir -p "$index/fimohits"

# Motif ids must match IC.txt, which is upper-cased.
awk '/^MOTIF/ { $0 = toupper($0) } { print }' "$meme" > "$tmp/motifs.meme"

python3 scripts/indexing/interval_lengths.py "$sequences" "$tmp/intervals.fa" "$index/promoter_lengths.txt"
cut -f1 "$index/promoter_lengths.txt" > "$index/universe.txt"

topn=$(python3 scripts/indexing/top_n.py "$topn" "$index/universe.txt")

python3 scripts/indexing/background.py "$tmp/intervals.fa" > "$index/genome.bg"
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
