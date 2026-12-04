#!/usr/bin/env bash
# Motif-pair enrichment on a genomic element (mRNA, exon, CDS or UTR).
#
# Isoforms of a gene are combined by one of two strategies:
#   longest  the isoform with the greatest total element length, all fragments
#   merged   the union of every isoform's intervals
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
source scripts/workflows/common.sh

usage() {
    cat <<'EOF'
Usage: ./pmet elements [options]

  -e, --element <elem>     mRNA | exon | CDS | 3UTR | 5UTR  [mRNA]
  -S, --strategy <name>    isoforms: longest | merged  [longest]
  -U, --keep-utr           longest + mRNA only: keep the UTRs (default: first to last CDS base)
  -N, --non-coding         exon only: also use genes and transcripts without a CDS
  -s, --genome <file>      genome FASTA, or .gz  [data/reference/TAIR10.fasta]
  -a, --annotation <file>  GFF3 or GTF, or .gz  [data/reference/TAIR10.gff3]
  -i, --gene-id <key>      annotation attribute with the gene name  [gene_id=]
  -m, --motifs <file>      MEME motif library  [data/motifs/Franco-Zorrilla_et_al_2014.meme]
  -g, --genes <file>       gene list; repeatable  [every data/genes/*.txt]
  -k, --max-hits <int>     max hits per sequence  [5]
  -n, --top <int>          sequences kept per motif, at most a fifth of them all  [5000]
  -f, --pvalue <num>       p-value threshold of a motif hit  [0.05]
  -c, --ic <int>           information content threshold  [4]
  -t, --threads <int>      threads  [4]
  -o, --output <dir>       results  [results/cli/elements/<strategy>_<element>]
  -K, --keep               keep intermediate files
  -h, --help               help
EOF
}

element=mRNA strategy=longest mrnaFull=No noncoding=No
genome=data/reference/TAIR10.fasta
anno=data/reference/TAIR10.gff3
meme=data/motifs/Franco-Zorrilla_et_al_2014.meme
gff_key=gene_id= gene_lists=() maxk=5 topn=5000 fimo=0.05 ic=4 threads=4 root= keep=

short_options "$@"
set -- ${args[@]+"${args[@]}"}
while getopts ':e:S:UNs:a:i:m:g:k:n:f:c:t:o:Kh' opt; do
    case $opt in
        e) element=$OPTARG ;; S) strategy=$OPTARG ;; U) mrnaFull=Yes ;; N) noncoding=Yes ;;
        s) genome=$OPTARG ;; a) anno=$OPTARG ;; i) gff_key=$OPTARG ;; m) meme=$OPTARG ;; g) gene_lists+=("$OPTARG") ;;
        k) maxk=$OPTARG ;; n) topn=$OPTARG ;; f) fimo=$OPTARG ;; c) ic=$OPTARG ;;
        t) threads=$OPTARG ;; o) root=$OPTARG ;; K) keep=1 ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"

case $strategy in longest|merged) ;; *) die "-S must be longest or merged" ;; esac
case $element in
    mRNA|exon|CDS|three_prime_UTR|five_prime_UTR) ;;
    3UTR) element=three_prime_UTR ;;
    5UTR) element=five_prime_UTR ;;
    *) die "-e must be mRNA, exon, CDS, 3UTR or 5UTR" ;;
esac
[[ $mrnaFull == No || ( $strategy == longest && $element == mRNA ) ]] || die "-U needs -S longest -e mRNA"
[[ $noncoding == No || $element == exon ]] || die "-N needs -e exon"
check_numbers "$maxk" "$topn" "$fimo" "$ic" "$threads"
(( ${#gene_lists[@]} )) || gene_lists=(data/genes/*.txt)
same=$(for f in "${gene_lists[@]}"; do basename "$f" .txt; done | sort | uniq -d)
[[ -z $same ]] || die "gene lists need different file names, results are stored by name: $same"

if [[ ! -s $genome || ! -s $anno ]] && [[ $genome == data/reference/TAIR10.fasta ]]; then
    bash scripts/fetch_data.sh --reference
fi
need_file "$genome" genome
need_file "$anno" annotation
need_file "$meme" "motif library"
for f in "${gene_lists[@]}"; do need_file "$f" "gene list"; done
need_cmd python3
need_bin pmet_index pmet_pair
tmp=$(mktemp -d)
trap 'rm -rf "${tmp:?}"' EXIT
fasta=$(unpacked "$genome" "$tmp/genome.fa")
gff=$(unpacked "$anno" "$tmp/unpacked.gff3")
gff=$(as_gff3 "$gff" "$tmp/from_gtf.gff3")
gff=$(match_chromosomes "$fasta" "$gff" "$tmp/annotation.gff3")

root=${root:-results/cli/elements/${strategy}_${element}}
index=${root:?}/indexing
fresh_dir "$index" "$genome" "$anno" "$meme" "${gene_lists[@]}"
fresh_dir "$root/pairing" "$genome" "$anno" "$meme" "${gene_lists[@]}"
universefile=$index/universe.txt

stage homotypic 1 2 "Homotypic indexing ($strategy $element)"

# One sequence per gene: see the script for how isoforms and fragments combine.
build_options=(--element "$element" --strategy "$strategy" --id-key "$gff_key")
[[ $mrnaFull == No ]] || build_options+=(--keep-utr)
[[ $noncoding == No ]] || build_options+=(--non-coding)
python3 scripts/indexing/build_elements.py --genome "$fasta" --gff3 "$gff" --out-dir "$index" "${build_options[@]}"
topn=$(python3 scripts/indexing/top_n.py "$topn" "$universefile")

# Background from the scanned sequences, so p-values fit their composition.
python3 scripts/indexing/background.py "$index/promoter.fa" > "$index/promoter.bg"

# Motif ids join IC.txt, binomial_thresholds.txt and fimohits/, so all are upper case.
awk '/^MOTIF/ { $0 = toupper($0) } { print }' "$meme" > "$index/meme_upper.meme"
python3 scripts/indexing/calculate_ic_from_meme.py "$index/meme_upper.meme" "$index/IC.txt"

nummotifs=$(count_motifs "$meme")
mkdir -p "$index/fimohits"
OMP_NUM_THREADS=$threads build/pmet_index \
    --no-qvalue --text --verbosity 1 --thresh "$fimo" --topn "$topn" --topk "$maxk" \
    --bgfile "$index/promoter.bg" --oc "$index" \
    "$index/meme_upper.meme" "$index/promoter.fa" "$index/promoter_lengths.txt"

if [[ -z $keep ]]; then
    rm -f "${index:?}/promoter.fa" "${index:?}/promoter.bg" "${index:?}/meme_upper.meme"
fi
found=$(find "$index/fimohits" -maxdepth 1 -type f -name '*.bin' | wc -l | tr -d ' ')
(( found > 0 )) || die "no motif has a hit at -f $fimo"
(( found == nummotifs )) || log "$((nummotifs - found)) of $nummotifs motifs have no hit at -f $fimo and are left out"
python3 scripts/indexing/check_homotypic_contract.py "$index" || die "index failed validation"

stage heterotypic 2 2 "Heterotypic pairing, ${#gene_lists[@]} gene list(s)"
paired=0
for genes in "${gene_lists[@]}"; do
    task=$(basename "$genes" .txt)
    out=$root/pairing/$task
    # A list with no gene carrying this element is skipped, not an error.
    if ! has_indexed_gene "$genes" "$universefile"; then
        log "$task: no gene in the $element index, skipped"
        continue
    fi
    run_pairing "$index" "$genes" "$out" "$ic" "$threads"
    summary=$(finish_pairing elements "$index" "$out" \
        element="$element" strategy="$strategy" mrna_keep_utr="$mrnaFull" non_coding="$noncoding" max_match="$maxk" \
        sequence_num="$topn" fimo_threshold="$fimo" ic_threshold="$ic" \
        input:genome="$genome" input:annotation="$anno" input:motifs="$meme" input:genes="$genes")
    log "$task: $(tail -n 1 <<<"$summary")"
    paired=$((paired + 1))
done
(( paired > 0 )) || die "no gene of any list is in the $element index"
clear_progress
