#!/usr/bin/env bash
# Pair a gene list against an existing homotypic index.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: pair.sh -d <index_dir> -g <gene_list> -o <out_dir> [options]

  -d <dir>    homotypic index (universe.txt, promoter_lengths.txt,
              binomial_thresholds.txt, IC.txt, fimohits/)
  -g <file>   gene list: "gene" or "cluster<TAB>gene" per line
  -o <dir>    output (motif_output.txt, run.json, plot/)
  -c <int>    information content threshold            [4]
  -t <int>    threads                                  [4]
  -h          help
EOF
}

index= genes= out= ic=4 threads=4
while getopts ':d:g:o:c:t:h' opt; do
    case $opt in
        d) index=$OPTARG ;; g) genes=$OPTARG ;; o) out=$OPTARG ;;
        c) ic=$OPTARG ;; t) threads=$OPTARG ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"
[[ -n $index && -n $genes && -n $out ]] || { usage >&2; die "-d, -g and -o are required"; }
[[ -d $index ]] || die "index directory not found: $index"

stage heterotypic 1 2 "Heterotypic pairing"
run_pairing "$index" "$genes" "$out" "$ic" "$threads"

stage heatmaps 2 2 "Generating heatmaps"
finish_pairing pair "$index" "$out" index="$index" ic_threshold="$ic" input:genes="$genes"
clear_progress
