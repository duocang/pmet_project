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
Usage: elements.sh [options]

  -e <elem>   mRNA | exon | CDS | 3UTR | 5UTR          [mRNA]
  -S <name>   isoform strategy: longest | merged       [longest]
  -U          longest + mRNA only: keep the UTRs (default subtracts them)
  -s <file>   genome FASTA              [data/reference/TAIR10.fasta]
  -a <file>   GFF3 annotation           [data/reference/TAIR10.gff3]
  -m <file>   MEME motif library        [data/motifs/Franco-Zorrilla_et_al_2014.meme]
  -g <file>   gene list; repeatable     [every data/genes/*.txt]
  -k <int>    max hits per sequence     [5]
  -n <int>    sequences kept per motif  [5000]
  -f <num>    FIMO p-value threshold    [0.05]
  -c <int>    information content threshold  [4]
  -t <int>    threads                   [4]
  -o <dir>    output root               [results/cli/elements_<strategy>_<element>]
  -K          keep intermediate files
  -h          help
EOF
}

element=mRNA strategy=longest mrnaFull=No
genome=data/reference/TAIR10.fasta
anno=data/reference/TAIR10.gff3
meme=data/motifs/Franco-Zorrilla_et_al_2014.meme
gene_lists=() maxk=5 topn=5000 fimo=0.05 ic=4 threads=4 root= keep=

while getopts ':e:S:Us:a:m:g:k:n:f:c:t:o:Kh' opt; do
    case $opt in
        e) element=$OPTARG ;; S) strategy=$OPTARG ;; U) mrnaFull=Yes ;;
        s) genome=$OPTARG ;; a) anno=$OPTARG ;; m) meme=$OPTARG ;; g) gene_lists+=("$OPTARG") ;;
        k) maxk=$OPTARG ;; n) topn=$OPTARG ;; f) fimo=$OPTARG ;; c) ic=$OPTARG ;;
        t) threads=$OPTARG ;; o) root=$OPTARG ;; K) keep=1 ;;
        h) usage; exit 0 ;;
        *) usage >&2; die "bad option -$OPTARG" ;;
    esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || die "unexpected argument: $1"

case $strategy in longest|merged) ;; *) die "-S must be longest or merged" ;; esac
gff3id='Parent=transcript:'
case $element in
    mRNA) gff3id='ID=transcript:' ;;
    exon|CDS|three_prime_UTR|five_prime_UTR) ;;
    3UTR) element=three_prime_UTR ;;
    5UTR) element=five_prime_UTR ;;
    *) die "-e must be mRNA, exon, CDS, 3UTR or 5UTR" ;;
esac
[[ $mrnaFull == No || ( $strategy == longest && $element == mRNA ) ]] || die "-U needs -S longest -e mRNA"
(( ${#gene_lists[@]} )) || gene_lists=(data/genes/*.txt)

if [[ ! -s $genome || ! -s $anno ]] && [[ $genome == data/reference/TAIR10.fasta ]]; then
    bash scripts/fetch_data.sh --reference
fi
need_file "$genome" genome
need_file "$anno" annotation
need_file "$meme" "motif library"
for f in "${gene_lists[@]}"; do need_file "$f" "gene list"; done
need_cmd bedtools fasta-get-markov python3
need_bin indexing_fimo_fused pairing_parallel
check_chromosomes "$genome" "$anno"

root=${root:-results/cli/elements_${strategy}_${element}}
index=${root:?}/indexing
rm -rf "${root:?}"
mkdir -p "$index"
universefile=$index/universe.txt
bedfile=$index/${element}.bed

stage homotypic 1 2 "Homotypic indexing ($strategy $element)"

# -------------------------------------------------------------------------------------------
# 1. Parse GFF3 into a BED table in a single pass (common).
#    Output columns: chrom, start(0-based), end, transcript_id, 1, strand.
#    GFF3 is 1-based closed; BED is 0-based half-open: BED_start = GFF3_start - 1.
#    Filters: feature type == $element, start < end, attribute key present.
awk -F'\t' -v OFS='\t' -v elem="$element" -v key="$gff3id" '
    /^#/ { next }
    $3 == elem && $4 < $5 {
        n = split($9, attrs, ";")
        for (i = 1; i <= n; i++) {
            if (substr(attrs[i], 1, length(key)) == key) {
                print $1, $4-1, $5, substr(attrs[i], length(key)+1), 1, $7
                next
            }
        }
    }
' "$anno" > "$bedfile"

if [ ! -s "$bedfile" ]; then
    die "no ${element} rows with attribute '${gff3id}' in $anno"
fi


# -------------------------------------------------------------------------------------------
# 2. Isoform-aggregation strategy. Both branches leave $bedfile holding
#    gene-id-labelled rows (column 4), possibly multiple per gene.
if [ "$strategy" = "longest" ]; then

    # 2a. Per gene, pick the transcript with the greatest total element length.
    #     For multi-fragment elements (exon/CDS/UTR) we must sum per transcript
    #     BEFORE comparing across isoforms, otherwise we would keep only the
    #     single longest fragment.
    awk -F'\t' '
    {
        tid = $4
        gid = tid; sub(/\..*/, "", gid)
        sum[tid] += $3 - $2
        gene[tid] = gid
    }
    END {
        for (t in sum) {
            g = gene[t]
            if (!(g in bestSum) || sum[t] > bestSum[g]) {
                bestSum[g] = sum[t]; bestTid[g] = t
            }
        }
        for (g in bestTid) print bestTid[g]
    }' "$bedfile" > "$index/chosen_transcripts.txt"

    # 2b. Keep every row of a chosen transcript, relabel column 4 with the gene
    #     id. For mRNA this is one row per gene; for sub-elements it is all
    #     fragments of the chosen isoform.
    awk -F'\t' -v OFS='\t' '
        NR==FNR { chosen[$1] = 1; next }
        ($4 in chosen) {
            gid = $4; sub(/\..*/, "", gid); $4 = gid
            print
        }
    ' "$index/chosen_transcripts.txt" "$bedfile" \
        | sort -k4,4 -k2,2n > "$bedfile.tmp"
    mv "$bedfile.tmp" "$bedfile"

    # 2c. (mRNA + mrnaFull=No only) Subtract the SAME chosen transcripts'
    #     UTRs from the mRNA intervals — using chosen_transcripts.txt
    #     guarantees we only remove UTRs belonging to the kept isoform.
    if [ "$element" = "mRNA" ] && [ "$mrnaFull" = "No" ]; then
        for item in three_prime_UTR five_prime_UTR; do
            awk -F'\t' -v OFS='\t' -v elem="$item" -v key="Parent=transcript:" '
                /^#/ { next }
                $3 == elem && $4 < $5 {
                    n = split($9, attrs, ";")
                    for (i = 1; i <= n; i++) {
                        if (substr(attrs[i], 1, length(key)) == key) {
                            print $1, $4-1, $5, substr(attrs[i], length(key)+1), 1, $7
                            next
                        }
                    }
                }
            ' "$anno" \
            | awk -F'\t' -v OFS='\t' '
                NR==FNR { chosen[$1] = 1; next }
                ($4 in chosen) { gid = $4; sub(/\..*/, "", gid); $4 = gid; print }
            ' "$index/chosen_transcripts.txt" - \
            > "$index/${item}.bed"
        done

        cp "$bedfile" "$index/with_overlapping.bed"
        bedtools subtract -a "$bedfile"                   -b "$index/three_prime_UTR.bed" > "$index/tmp.bed"
        bedtools subtract -a "$index/tmp.bed" -b "$index/five_prime_UTR.bed"  > "$bedfile.tmp"
        rm -f "$index/tmp.bed"
        mv "$bedfile.tmp" "$bedfile"
    fi

    rm -f "$index/chosen_transcripts.txt"

else
    # Strategy: merged. Drop the .N transcript suffix so all isoforms of a gene
    # share a key, sort by gene + chrom + start, then sweep once emitting one
    # row per maximal contiguous run. Book-ended intervals (end == next.start)
    # are merged — they describe the same continuous stretch of physical DNA
    # split into two annotation rows by alternative splicing or annotation
    # convention; a TF binding site that spans the boundary should still be
    # detected. Matches `bedtools merge` default semantics.
    awk -F'\t' -v OFS='\t' '{ sub(/\..*/, "", $4); print }' "$bedfile" \
        | sort -k4,4 -k1,1 -k2,2n \
        | awk -F'\t' -v OFS='\t' '
            function flush() { if (g != "") print chrom, s, e, g, ".", strand }
            {
                if ($4 != g || $1 != chrom || $2 > e) {
                    flush()
                    chrom = $1; s = $2; e = $3; g = $4; strand = $6
                } else if ($3 > e) {
                    e = $3
                }
            }
            END { flush() }
        ' > "$bedfile.tmp"
    mv "$bedfile.tmp" "$bedfile"
fi


# -------------------------------------------------------------------------------------------
# 3. Tag multi-interval genes with __GENE__N so FIMO treats each interval as
#    a distinct sequence; drop intervals <30bp (below typical TF motif widths
#    and too short to stabilise a local background). Idempotent when every
#    gene has a single row.
awk -F'\t' -v OFS='\t' '
    { n = ++seen[$4]; if (n > 1) $4 = "__" $4 "__" n; print }
' "$bedfile" \
    | awk -F'\t' '$3 - $2 >= 30' \
    | sort -k4,4 > "$bedfile.tmp"
mv "$bedfile.tmp" "$bedfile"


# -------------------------------------------------------------------------------------------
# 4. universe.txt — unique gene ids (strip the __N fragment suffix).
#    promoter_lengths.txt — length keyed by the FIMO sequence id (per interval),
#    because FIMO's --topn is a per-sequence budget.
awk -F'\t' '{ id = $4; sub(/^__/, "", id); sub(/__[0-9]+$/, "", id); print id }' \
    "$bedfile" | sort -u > "$universefile"
awk -F'\t' -v OFS='\t' '{ print $4, $3 - $2 }' "$bedfile" > "$index/promoter_lengths.txt"


# -------------------------------------------------------------------------------------------
# 5. Unwrap multi-line FASTA, then extract sequences with strand awareness.
#    bedtools -s reverse-complements negative-strand intervals.
#    bedtools -name + -s appends "(+)" or "(-)" and "::chrom:start-end" to the
#    header; strip both for clean FIMO input.
awk '/^>/ { if (NR != 1) print ""; print; next } { printf "%s", $0 } END { print "" }' \
    "$genome" > "$index/genome_stripped.fa"

bedtools getfasta \
    -fi  "$index/genome_stripped.fa" \
    -bed "$bedfile" \
    -name \
    -s \
    | sed -e 's/([+-])::.*//' -e 's/::.*//' > "$index/promoter.fa"

dup_ids=$(grep '^>' "$index/promoter.fa" | sort | uniq -d)
if [ -n "$dup_ids" ]; then
    die "duplicate FASTA ids after fragment tagging: $(head -3 <<<"$dup_ids" | tr '\n' ' ')"
fi


# -------------------------------------------------------------------------------------------
# 6. Zero-order Markov background from the promoter set itself, so FIMO
#    P-values are calibrated against the local composition of the scanned
#    sequences.
fasta-get-markov "$index/promoter.fa" > "$index/promoter.bg"


# -------------------------------------------------------------------------------------------
# 7. IC per motif (reads combined MEME directly; rows in deterministic
#    MEME-file order, motif IDs upper-cased so they line up with what
#    indexing_fimo_fused writes into binomial_thresholds.txt at step 8).
python3 "scripts/indexing/calculate_ic_from_meme.py" \
    "$meme" \
    "$index/IC.txt"


# -------------------------------------------------------------------------------------------
# 8. Run FIMO + PMET indexing as a single fused step.
#    Replaces the previous two-step flow (split MEME into batches ->
#    GNU parallel + per-batch fimo --topn/--topk -> separate pmet indexer)
#    that depended on PMET-patched fimo flags absent from upstream MEME.
#    indexing_fimo_fused has internal OpenMP motif batching + writes
#    binomial_thresholds.txt at $index and per-motif binary
#    fimohits/*.bin (PMETBN01 format). Same call shape as
#    scripts/workflows/{intervals,promoter}.sh.
nummotifs=$(count_motifs "$meme")
mkdir -p "$index/fimohits"
OMP_NUM_THREADS=$threads build/indexing_fimo_fused \
    --no-qvalue --text --verbosity 1 --thresh "$fimo" --topn "$topn" --topk "$maxk" \
    --bgfile "$index/promoter.bg" --oc "$index" \
    "$meme" "$index/promoter.fa" "$index/promoter_lengths.txt"


# -------------------------------------------------------------------------------------------
# 9. Collapse per-interval results back to gene level:
#    - promoter_lengths: sum interval lengths per gene (text, awk).
#    - fimohits/*.bin: strip __GENE__N -> GENE in the sequence name pool,
#      group by gene, keep top $maxk hits per gene by ascending p-value,
#      filter against the motif's binomial threshold. Done in Python because
#      indexing_fimo_fused emits PMETBN01 binary that needs proper parsing
#      (length-prefixed records, name-pool offsets) — sed/awk on bytes
#      would corrupt the file.
#    Idempotent when each gene has a single interval.
awk -F'\t' '{
    sub(/^__/, "", $1); sub(/__[0-9]+$/, "", $1)
    sum[$1] += $2
}
END { for (g in sum) print g "\t" sum[g] }' \
    "$index/promoter_lengths.txt" \
    > "$index/promoter_lengths.tmp"
mv "$index/promoter_lengths.tmp" "$index/promoter_lengths.txt"

python3 "scripts/indexing/collapse_element_fimohits.py" \
    "$index" "$maxk"


if [[ -z $keep ]]; then
    rm -f "${bedfile:?}" "${index:?}/five_prime_UTR.bed" "${index:?}/three_prime_UTR.bed" \
        "${index:?}/with_overlapping.bed" "${index:?}/genome_stripped.fa" \
        "${index:?}/genome_stripped.fa.fai" "${index:?}/promoter.bg" "${index:?}/promoter.fa"
fi
found=$(find "$index/fimohits" -maxdepth 1 -type f -name '*.bin' | wc -l | tr -d ' ')
(( found == nummotifs )) || die "$found fimohits files for $nummotifs motifs (a motif may have no hit at -f $fimo)"
python3 scripts/indexing/check_homotypic_contract.py "$index" || die "index failed validation"

stage heterotypic 2 2 "Heterotypic pairing, ${#gene_lists[@]} gene list(s)"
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
        element="$element" strategy="$strategy" mrna_keep_utr="$mrnaFull" max_match="$maxk" \
        sequence_num="$topn" fimo_threshold="$fimo" ic_threshold="$ic" \
        input:genome="$genome" input:annotation="$anno" input:motifs="$meme" input:genes="$genes")
    log "$task: $(tail -n 1 <<<"$summary")"
done
clear_progress
