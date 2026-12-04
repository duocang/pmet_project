#!/usr/bin/env bash
# Parameter sweep on promoters: one index per (length, maxk, topn), paired
# against every gene list.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet sweep [options] [-- <promoter options for the index>]

  -o, --output <dir>    results, one folder per run: <list>_LEN*_K*_N*/  [results/cli/sweep]
  -c, --ic <int>        information content threshold  [4]
  -t, --threads <int>   threads  [8]
  -h, --help            help

Grid and gene lists come from the environment, space separated:
  LENGTHS   promoter lengths   [50 200 500 1000 1500 2500 5000]
  MAXKS     max hits           [1 2 3 4 5 6 7 8 9]
  TOPNS     promoters kept     [5000]
  GENES     gene list files    [the three TAIR10 example lists]
EOF
}

root=results/cli/sweep ic=4 threads=8
short_options "$@"
set -- ${args[@]+"${args[@]}"}
while getopts ':o:c:t:h' opt; do
    case $opt in
        o) root=$OPTARG ;; c) ic=$OPTARG ;; t) threads=$OPTARG ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
[[ -n $root ]] || die "-o must not be empty"
check_numbers 1 1 1 "$ic" "$threads"
for arg in "$@"; do
    case $arg in
        -c*|--ic*|-g*|--genes*)
            die "$arg has no effect after --: use -c before it, and GENES" ;;
        -p*|--length*|-k*|--max-hits*|-n*|--top*|-o*|--output*|-t*|--threads*|-I|--index-only)
            die "$arg is set by sweep and cannot be passed after -- (use LENGTHS, MAXKS, TOPNS, -o, -t)" ;;
    esac
done
[[ $root == /* ]] || root=$PWD/$root       # promoter and pair resolve paths again

read -r -a lengths <<< "${LENGTHS:-50 200 500 1000 1500 2500 5000}"
read -r -a maxks   <<< "${MAXKS:-1 2 3 4 5 6 7 8 9}"
read -r -a topns   <<< "${TOPNS:-5000}"
read -r -a lists   <<< "${GENES:-data/genes/genes_cell_type_treatment.txt data/genes/salt_top300.txt data/genes/heat_top300.txt}"
same=$(for f in "${lists[@]}"; do basename "$f" .txt; done | sort | uniq -d)
[[ -z $same ]] || die "gene lists need different file names, results are stored by name: $same"

mkdir -p "$root/logs"
index=$(mktemp -d "$root/.index.XXXXXX")
trap 'rm -rf "${index:?}"' EXIT
for p in "${lengths[@]}"; do
    for k in "${maxks[@]}"; do
        for n in "${topns[@]}"; do
            combo=LEN${p}_K${k}_N${n}
            log "$combo"
            bash scripts/workflows/promoter.sh "$@" -I -p "$p" -k "$k" -n "$n" -t "$threads" \
                -o "$index" > "$root/logs/$combo.log" 2>&1 \
                || die "indexing failed: $root/logs/$combo.log"
            grep 'lowered to' "$root/logs/$combo.log" || true       # the folder name still says N$n
            for genes in "${lists[@]}"; do
                name=$(basename "$genes" .txt)
                summary=$(bash scripts/workflows/pair.sh -d "$index/indexing" -g "$genes" -c "$ic" -t "$threads" \
                    -o "$root/${name}_$combo")
                log "  $name: $(tail -n 1 <<<"$summary")"
            done
        done
    done
done
