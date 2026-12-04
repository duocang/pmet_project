#!/usr/bin/env bash
# Pair a gene list against an existing homotypic index.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet pair -d <index> -g <gene_list> [options]

  -d, --index <dir>     index folder, or the name of a pre-computed one,
                        e.g. Arabidopsis_thaliana/CIS-BP2
  -g, --genes <file>    gene list: "gene" or "cluster<TAB>gene" per line
  -o, --output <dir>    results  [results/cli/pair]
  -c, --ic <int>        information content threshold  [4]
  -t, --threads <int>   threads  [4]
  -h, --help            help
EOF
}

index= genes= out=results/cli/pair ic=4 threads=4
short_options "$@"
set -- ${args[@]+"${args[@]}"}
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
[[ -n $index && -n $genes && -n $out ]] || { usage >&2; die "-d and -g are required"; }
check_numbers 1 1 1 "$ic" "$threads"
[[ -d $index ]] || index=data/precomputed_indexes/$index
[[ -d $index ]] || die "no such index: ${index#data/precomputed_indexes/}"

stage heterotypic 1 2 "Heterotypic pairing"
run_pairing "$index" "$genes" "$out" "$ic" "$threads"

stage heatmaps 2 2 "Generating heatmaps"
finish_pairing pair "$index" "$out" index="$index" ic_threshold="$ic" input:genes="$genes"
clear_progress
