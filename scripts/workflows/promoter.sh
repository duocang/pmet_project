#!/usr/bin/env bash
# Promoter analysis from a genome: homotypic index, then motif-pair enrichment.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet promoter [options]

Inputs
  -s, --genome <file>       genome FASTA, or .gz  [data/reference/TAIR10.fasta]
  -a, --annotation <file>   GFF3 or GTF, or .gz  [data/reference/TAIR10.gff3]
  -m, --motifs <file>       MEME motif library  [data/motifs/Franco-Zorrilla_et_al_2014.meme]
  -g, --genes <file>        gene list  [data/genes/genes_cell_type_treatment.txt]
Promoters
  -i, --gene-id <key>       annotation attribute with the gene name  [gene_id=]
  -F, --gene-features <set> genes to index: all | strict (type "gene" only)  [all]
  -p, --length <bp>         window upstream of the TSS, gap included  [1000]
  -G, --gap <bp>            gap between promoter and TSS; above 0 turns the UTR off  [0]
  -v, --overlap <mode>      NoOverlap: stop at the next gene | AllowOverlap  [NoOverlap]
  -u, --utr <yn>            include the 5' UTR, up to its first intron  [Yes]
Motif scan and pairing
  -k, --max-hits <int>      max hits per promoter  [5]
  -n, --top <int>           promoters kept per motif, at most a fifth of them all  [5000]
  -f, --pvalue <num>        p-value threshold of a motif hit  [0.05]
  -c, --ic <int>            information content threshold  [4]
  -t, --threads <int>       threads  [4]
Output
  -o, --output <dir>        results: indexing/ and pairing/  [results/cli/promoter]
  -I, --index-only          build the index only
  -K, --keep                keep intermediate files
  -h, --help                help
EOF
}

genome=data/reference/TAIR10.fasta
anno=data/reference/TAIR10.gff3
meme=data/motifs/Franco-Zorrilla_et_al_2014.meme
genes=data/genes/genes_cell_type_treatment.txt
gff_key=gene_id= features=all length=1000 gap=0 overlap=NoOverlap utr=Yes
maxk=5 topn=5000 fimo=0.05 ic=4 threads=4
root=results/cli/promoter
index_only= extra=()

short_options "$@"
set -- ${args[@]+"${args[@]}"}
while getopts ':s:a:m:g:i:F:p:G:v:u:k:n:f:c:t:o:IKh' opt; do
    case $opt in
        s) genome=$OPTARG ;; a) anno=$OPTARG ;; m) meme=$OPTARG ;; g) genes=$OPTARG ;;
        i) gff_key=$OPTARG ;; F) features=$OPTARG ;; p) length=$OPTARG ;; G) gap=$OPTARG ;;
        v) overlap=$OPTARG ;; u) utr=$OPTARG ;; k) maxk=$OPTARG ;; n) topn=$OPTARG ;;
        f) fimo=$OPTARG ;; c) ic=$OPTARG ;; t) threads=$OPTARG ;;
        o) root=$OPTARG ;; I) index_only=1 ;; K) extra+=(--keep-intermediate) ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"
[[ -n $root ]] || die "-o must not be empty"
index=$root/indexing out=$root/pairing

case $overlap in NoOverlap|AllowOverlap) ;; *) die "-v must be NoOverlap or AllowOverlap" ;; esac
case $features in all|strict) ;; *) die "-F must be all or strict" ;; esac
[[ $length =~ ^[1-9][0-9]*$ && $gap =~ ^(0|[1-9][0-9]*)$ ]] || die "-p and -G must be whole numbers"
(( length - gap >= 20 )) || die "-p must exceed -G by at least 20"
check_numbers "$maxk" "$topn" "$fimo" "$ic" "$threads"
utr=$(yes_no "$utr")
if (( gap > 0 )); then utr=No; fi

if [[ ! -s $genome || ! -s $anno ]] && [[ $genome == data/reference/TAIR10.fasta ]]; then
    bash scripts/fetch_data.sh --reference
fi
need_file "$genome" genome
need_file "$anno" annotation
need_file "$meme" "motif library"
[[ -n $index_only ]] || need_file "$genes" "gene list"
need_cmd python3
need_bin pmet_index
[[ -n $index_only ]] || need_bin pmet_pair
tmp=$(mktemp -d)
trap 'rm -rf "${tmp:?}"' EXIT
fasta=$(unpacked "$genome" "$tmp/genome.fa")
gff=$(unpacked "$anno" "$tmp/unpacked.gff3")
gff=$(as_gff3 "$gff" "$tmp/from_gtf.gff3")
gff=$(match_chromosomes "$fasta" "$gff" "$tmp/annotation.gff3")

total=3; [[ -z $index_only ]] || total=1
label="Homotypic motif search (motif scan)"
stage homotypic 1 $total "$label"
fresh_dir "$index" "$genome" "$anno" "$meme" "$genes"
[[ -n $index_only ]] || fresh_dir "$out" "$genome" "$anno" "$meme" "$genes"
monitor=$(start_fimo_monitor "$index/fimohits" "$(count_motifs "$meme")" homotypic 1 $total "$label")
python3 scripts/indexing/run_homotypic.py \
    --genome "$fasta" --anno "$gff" --meme "$meme" --output-dir "$index" \
    --length "$length" --gap "$gap" --maxk "$maxk" --topn "$topn" --fimothresh "$fimo" \
    --overlap "$overlap" --utr "$utr" --gff3-id-key "$gff_key" --gene-features "$features" \
    --threads "$threads" --bin-index build/pmet_index ${extra[@]+"${extra[@]}"}
stop_fimo_monitor "$monitor"

if [[ -z $index_only ]]; then
    stage heterotypic 2 3 "Heterotypic pairing"
    run_pairing "$index" "$genes" "$out" "$ic" "$threads"

    stage heatmaps 3 3 "Generating heatmaps"
    topn=$(python3 scripts/indexing/top_n.py "$topn" "$index/universe.txt" 2>/dev/null)     # as indexed
    finish_pairing promoter "$index" "$out" \
        promoter_length="$length" gap="$gap" overlap="$overlap" utr5="$utr" gff3_id_key="$gff_key" \
        gene_features="$features" max_match="$maxk" promoter_num="$topn" fimo_threshold="$fimo" \
        ic_threshold="$ic" \
        input:genome="$genome" input:annotation="$anno" input:motifs="$meme" input:genes="$genes"
fi
clear_progress
