#!/usr/bin/env bash
# Parameter sweep on promoters: one index per (length, maxk, topn), paired
# against every gene list.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet sweep [options] [-- <promoter options>]

  -o, --output <dir>    results, one folder per run: <list>_LEN*_K*_N*/  [results/cli/sweep]
  -t, --threads <int>   threads  [8]
  -h, --help            help

Grid and gene lists come from the environment, space separated:
  LENGTHS   promoter lengths   [50 200 500 1000 1500 2500 5000]
  MAXKS     max hits           [1 2 3 4 5 6 7 8 9]
  TOPNS     promoters kept     [5000]
  GENES     gene list files    [the three TAIR10 example lists]
EOF
}

root=results/cli/sweep threads=8
short_options "$@"
set -- ${args[@]+"${args[@]}"}
while getopts ':o:t:h' opt; do
    case $opt in
        o) root=$OPTARG ;; t) threads=$OPTARG ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
[[ -n $root ]] || die "-o must not be empty"
[[ $root == /* ]] || root=$PWD/$root       # promoter and pair resolve paths again

read -r -a lengths <<< "${LENGTHS:-50 200 500 1000 1500 2500 5000}"
read -r -a maxks   <<< "${MAXKS:-1 2 3 4 5 6 7 8 9}"
read -r -a topns   <<< "${TOPNS:-5000}"
read -r -a lists   <<< "${GENES:-data/genes/genes_cell_type_treatment.txt data/genes/salt_top300.txt data/genes/heat_top300.txt}"

mkdir -p "$root/logs"
for p in "${lengths[@]}"; do
    for k in "${maxks[@]}"; do
        for n in "${topns[@]}"; do
            combo=LEN${p}_K${k}_N${n}
            log "$combo"
            bash scripts/workflows/promoter.sh -I -p "$p" -k "$k" -n "$n" -t "$threads" \
                -o "$root/index" "$@" > "$root/logs/$combo.log" 2>&1 \
                || die "indexing failed: $root/logs/$combo.log"
            grep 'lowered to' "$root/logs/$combo.log" || true       # the folder name still says N$n
            for genes in "${lists[@]}"; do
                name=$(basename "$genes" .txt)
                summary=$(bash scripts/workflows/pair.sh -d "$root/index/indexing" -g "$genes" -t "$threads" \
                    -o "$root/${name}_$combo")
                log "  $name: $(tail -n 1 <<<"$summary")"
            done
        done
    done
done
rm -rf "${root:?}/index"
