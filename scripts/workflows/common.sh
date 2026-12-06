# shellcheck shell=bash
# Shared by the workflows in this directory. Source it from the repo root.

# A byte order mark, which Windows editors and spreadsheets put in front of a file.
bom=$'\xef\xbb\xbf'

log()       { printf '%s\n' "$*"; }
die()       { printf 'error: %s\n' "$*" >&2; exit 1; }
need_file() { [[ -s $1 ]] || die "${2:-file} missing or empty: $1"; }
need_unpacked() {
    local f
    for f in "$@"; do
        [[ $(od -An -tx1 -N2 "$f" | tr -d ' \n') != 1f8b ]] || die "$f is compressed: run gunzip on it first"
    done
}
# Fill `args` with the command line, long options replaced by the short ones that
# the caller's usage text lists next to them. File names given from another folder
# (PMET_FROM, set by ./pmet) become absolute, unless they only exist here.
short_options() {
    local help arg name short='' from=${PMET_FROM:-$PWD}
    help=$(usage)
    args=()
    while (( $# )); do
        arg=$1; shift
        if [[ $arg == -- ]]; then args+=(-- "$@"); return; fi
        if [[ $arg == --* ]]; then
            name=${arg%%=*}
            short=$(awk -v name="$name" '$1 ~ /^-[A-Za-z],$/ && $2 == name { print substr($1, 1, 2) }' <<< "$help")
            [[ -n $short ]] || { usage >&2; die "unknown option $name"; }
            args+=("$short")
            [[ $arg == *=* ]] || continue
            arg=${arg#*=}
        fi
        if [[ $short == -[samgdo] && -n $arg && $arg != /* && $from != "$PWD" ]] &&
            [[ $short == -o || -e $from/$arg ]]; then
            arg=$from/$arg
        fi
        short=$arg
        args+=("$arg")
    done
}

# Print the file to read: an unpacked copy of a .gz, else the file itself. Goes by
# name only: the web application unpacks uploads itself, up to a size limit.
unpacked() {  # <file> <copy>
    if [[ $1 != *.gz ]]; then printf '%s\n' "$1"; return; fi
    gzip -dc "$1" > "$2" || die "cannot unpack $1"
    printf '%s\n' "$2"
}
# Print the annotation to read: a GFF3 copy of a GTF, else the file itself.
as_gff3() {  # <annotation> <copy>
    # The first row that is clearly one or the other decides: AUGUSTUS writes gene and
    # transcript rows with a bare id, which is neither.
    if ! awk -F'\t' '!/^#/ && NF > 8 { if ($9 ~ /^ *[A-Za-z_]+ +"/) { gtf = 1; exit }; if ($9 ~ /^[^ ";]*=/) exit }
                     END { exit !gtf }' "$1"; then
        printf '%s\n' "$1"; return
    fi
    python3 scripts/indexing/gtf_to_gff3.py "$1" > "$2" || die "cannot read the GTF $1"
    printf '%s\n' "$2"
}
need_cmd()  { local c; for c in "$@"; do command -v "$c" >/dev/null || die "required tool not found: $c"; done; }
need_bin()  { local b; for b in "$@"; do [[ -x build/$b ]] || die "build/$b not found — run 'make build'"; done; }

# Scan and pairing numbers, checked before hours of work depend on them.
check_numbers() {  # <max hits> <top> <p-value> <ic> <threads>
    local n
    for n in "$1" "$2" "$5"; do
        [[ $n =~ ^[1-9][0-9]*$ ]] || die "-k, -n and -t must be whole numbers above 0, got '$n'"
    done
    awk -v p="$3" 'BEGIN { exit !(p ~ /^[0-9.]+([eE]-?[0-9]+)?$/ && p > 0 && p <= 1) }' || die "-f must be above 0 and at most 1, got '$3'"
    # The range of the web form; the engine itself takes any finite number.
    [[ $4 =~ ^[0-9]{1,2}$ ]] && (( 10#$4 >= 2 && 10#$4 <= 32 )) || die "-c must be a whole number from 2 to 32, got '$4'"
}

# "Yes" or "No" from the usual spellings; anything else is an error.
yes_no() {
    case $(printf '%s' "$1" | tr '[:upper:]' '[:lower:]') in
        yes|y|true) printf 'Yes' ;;
        no|n|false) printf 'No' ;;
        *) die "expected Yes or No, got '$1'" ;;
    esac
}

# Print the annotation to use. A GFF3 that says "1" against a FASTA that says
# "Chr1" would index nothing, so names differing only in style (chr1, Chr01, 1;
# ChrM, MT; ChrC, Pt) are rewritten to the FASTA's, in a copy. Stops if most of
# the annotation still has no sequence; a few scaffolds may be missing.
match_chromosomes() {  # <genome.fa> <annotation.gff3> <copy>
    local names
    need_unpacked "$1" "$2"
    names=$(export LC_ALL=C; awk '
        function plain(n) {
            n = tolower(n)
            sub(/^chr(omosome)?[._-]?/, "", n)
            if (n ~ /^0+[1-9]/) sub(/^0+/, "", n)
            return n == "mt" ? "m" : n == "pt" ? "c" : n
        }
        NR == FNR { if (NR == 1) fasta = $1; if (!known[$1]++) { same[plain($1)]++; name[plain($1)] = $1 }; next }
        { total += $1; if (!($2 in rows)) { order[++n] = $2; alike[plain($2)]++ }; rows[$2] += $1 }
        END {
            for (i = 1; i <= n; i++) {
                g = order[i]; p = plain(g)
                if (g in known) continue
                if (same[p] == 1 && alike[p] == 1) out = out g "\t" name[p] "\n"
                else { missing += rows[g]; if (gff == "") gff = g }
            }
            if (missing * 2 > total) printf "!GFF3 uses \047%s\047, FASTA uses \047%s\047", gff, fasta
            else printf "%s", out
        }' <(grep -E "^($bom)?>" "$1" | tr -d '\r' | sed -E "s/^($bom)?> *//") <(grep -v '^#' "$2" | cut -s -f1 | uniq -c))
    [[ $names != '!'* ]] || die "chromosome name mismatch: ${names#!}"
    if [[ -z $names ]]; then printf '%s\n' "$2"; return; fi
    log "chromosome names taken from the FASTA: $(head -3 <<< "$names" | awk '{printf "%s%s -> %s", s, $1, $2; s = ", "}') ..." >&2
    awk -F'\t' -v OFS='\t' '
        NR == FNR { to[$1] = $2; next }
        /^##sequence-region/ { split($0, f, " "); if (f[2] in to) $0 = f[1] " " to[f[2]] " " f[3] " " f[4] }
        $1 in to { $1 = to[$1] }
        { print }' <(printf '%s\n' "$names") "$2" > "$3"
    printf '%s\n' "$3"
}

# ---- progress -----------------------------------------------------------------
# The web worker sets PROGRESS_FILE; the page polls it and the liveness
# watchdog treats a file that stops changing as a stuck task. No-op in the CLI.

emit_progress() {  # <stage> <index> <total> <label>
    [[ -z "${PROGRESS_FILE:-}" ]] && return 0
    local tmp="${PROGRESS_FILE}.tmp.$$"
    printf '{\n  "stage": "%s",\n  "stage_index": %s,\n  "total_stages": %s,\n  "label": "%s",\n  "updated_at": "%s"\n}\n' \
        "$1" "$2" "$3" "$4" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp" && mv -f "$tmp" "$PROGRESS_FILE"
}

clear_progress() {
    [[ -z "${PROGRESS_FILE:-}" ]] || rm -f "${PROGRESS_FILE:?}"
}

stage() {  # <stage> <index> <total> <label>
    log "[$2/$3] $4"
    emit_progress "$@"
}

# While FIMO scans, report one step per finished motif. The file is only
# rewritten when the count grows, so a wedged scan still trips the watchdog.
start_fimo_monitor() {  # <fimohits_dir> <motifs> <stage> <index> <total> <label>
    local dir=$1 motifs=$2 parent=$$
    if [[ -z "${PROGRESS_FILE:-}" ]] || (( motifs <= 0 )); then echo 0; return 0; fi
    # Redirect before backgrounding, or $(start_fimo_monitor ...) never returns.
    (
        last=-1
        while sleep "${PMET_FIMO_MONITOR_POLL_SEC:-30}"; do
            kill -0 "$parent" 2>/dev/null || exit 0
            n=0
            [[ -d $dir ]] && n=$(find "$dir" -maxdepth 1 -type f 2>/dev/null | wc -l | tr -d ' ')
            if [[ $n != "$last" ]]; then
                emit_progress "$3" "$4" "$5" "$6 — $n/$motifs motifs"
                last=$n
            fi
        done
    ) </dev/null >/dev/null 2>&1 &
    echo $!
}

stop_fimo_monitor() {  # <pid>; 0 or empty is a no-op
    [[ -z "${1:-}" || $1 == 0 ]] && return 0
    kill "$1" 2>/dev/null || true
    wait "$1" 2>/dev/null || true
}

# A motif starts at a line whose first word is MOTIF, as pmet_index reads it.
count_motifs() {  # <meme_file>
    if [[ -f $1 ]]; then awk '$1 == "MOTIF" { n++ } END { print n + 0 }' "$1"; else echo 0; fi
}

# Motif ids join IC.txt, binomial_thresholds.txt and fimohits/, so all are upper-cased.
upper_motif_ids() {  # <meme_file> <copy>
    awk '$1 == "MOTIF" { $0 = toupper($0) } { print }' "$1" > "$2"
}

# ---- pairing ------------------------------------------------------------------

# Ensembl ids match whatever their version (ENSG00000123456.7); in other ids the
# number after the dot can be part of the name.
gene_match='
    function bare(x) { if (x ~ /^ENS[A-Z]*G[0-9]+[.][0-9]+$/) sub(/[.][0-9]+$/, "", x); return x }
    function add(x) { known[x] = 1; alias[bare(x)] = x }
    function indexed(x) { return (x in known) ? x : (bare(x) in alias) ? alias[bare(x)] : x }
'
# A cluster that loses every gene is named on stderr, and two clusters that
# would be written under one name stop the run.
# Split a gene list into rows naming an indexed gene (exact match), written as
# "cluster<TAB>gene", and the rest. The engine splits at any white space and uses
# the cluster in a file name. Rows are "cluster gene", "gene<TAB>cluster" or "gene".
# Which column holds the gene is settled once for the whole list: a cluster may be
# named like a gene, and such a row must not be read backwards.
filter_genes() {  # <genes> <universe> <used_out> <missing_out>
    : > "$3"; : > "$4"
    awk -v used="$3" -v missing="$4" -v bom="$bom" "$gene_match"'
        FNR == 1 { sub("^" bom, "") }
        { gsub(/^[ \t]+|[ \t\r]+$/, "") }
        pass == 1 { add($1); next }
        !NF { next }
        {
            n = /\t/ ? split($0, f, /\t/) : split($0, f, " ")
            for (i = 1; i <= n; i++) { gsub(/^ +| +$/, "", f[i]); f[i] = indexed(f[i]) }
            for (g = 2; g <= n && !(f[g] in known); g++) ;
        }
        pass == 2 { if (g <= n) later++; else if (n > 1 && (f[1] in known)) first++; next }
        {
            if (n == 1 || first > later) g = 1
            if (g > n || !(f[g] in known)) {
                print > missing
                if (n > 1) { c = first > later ? f[2] : f[1]; gsub(/[ \/]+/, "_", c); if (c != "") lost[c] = 1 }
                next
            }
            cluster = ""
            if (g > 1) {
                for (i = 1; i < g; i++) if (f[i] != "") cluster = cluster == "" ? f[i] : cluster " " f[i]
            } else {
                for (i = 2; i <= n && cluster == ""; i++) if (f[i] != "") cluster = f[i]
            }
            if (cluster == "") cluster = "genes"
            given = cluster
            gsub(/[ \/]+/, "_", cluster)
            if ((cluster in written) && written[cluster] != given) {
                printf "error: clusters \"%s\" and \"%s\" would both be written as \"%s\"; rename one\n",
                    written[cluster], given, cluster > "/dev/stderr"
                failed = 1
                exit
            }
            written[cluster] = given
            print cluster "\t" f[g] > used
        }
        END {
            if (failed) exit 1
            for (c in lost) if (!(c in written))
                print "warning: no gene of cluster " c " is in the index; it is left out of the results" > "/dev/stderr"
        }
    ' pass=1 "$2" pass=2 "$1" pass=3 "$1"
}

has_indexed_gene() {  # <genes> <universe>
    awk -v bom="$bom" "$gene_match"'
         FNR == 1 { sub("^" bom, "") }
         { sub(/\r$/, "") }
         NR == FNR { add($1); next }
         { for (i = 1; i <= NF; i++) if (indexed($i) in known) found = 1 }
         END { exit !found }' "$2" "$1"
}

# Pair a gene list against a homotypic index: writes motif_output.txt,
# genes_used_PMET.txt, genes_not_found.txt and pmet.log.
run_pairing() {  # <index_dir> <genes> <out_dir> <ic_threshold> <threads>
    local index=$1 genes=$2 out=$3 f
    for f in universe.txt promoter_lengths.txt binomial_thresholds.txt IC.txt; do
        need_file "$index/$f" "index file"
    done
    [[ -d $index/fimohits ]] || die "index has no fimohits/: $index"
    need_file "$genes" "gene list"
    need_bin pmet_pair
    for f in genes_used_PMET.txt genes_not_found.txt; do
        [[ ! $genes -ef $out/$f ]] || die "$genes would be overwritten: choose another -o"
    done
    local lost
    lost=$(( $(grep -c . "$index/binomial_thresholds.txt") - $(find "$index/fimohits" -type f ! -name '.*' | wc -l) ))
    (( lost <= 0 )) || log "warning: $lost motifs of this index have no hit file and are left out; is the copy complete?"
    mkdir -p "${out:?}"
    rm -f "$out/motif_output.txt" "$out/run.json"      # a failed run must not leave old results
    filter_genes "$genes" "$index/universe.txt" "$out/genes_used_PMET.txt" "$out/genes_not_found.txt"
    [[ -s $out/genes_used_PMET.txt ]] || die "no gene in $genes is in the index universe"

    # The engine runs in its own directory, so nothing of the user's is touched.
    local work
    work=$(mktemp -d "$out/.pairing.XXXXXX")
    # The engine reports progress and errors on stderr; both go to the log, and
    # a failure is repeated so that the caller sees the reason.
    if ! build/pmet_pair \
        -d "$index" -g "$out/genes_used_PMET.txt" -i "$4" \
        -p promoter_lengths.txt -b binomial_thresholds.txt -c IC.txt -f fimohits \
        -o "$work" -t "$5" > "$out/pmet.log" 2>&1; then
        cat "$out/pmet.log" >&2
        die "pairing failed (see $out/pmet.log)"
    fi

    [[ -s $work/temp_results.txt ]] || die "pmet_pair wrote no results (see $out/pmet.log)"
    mv -f "$work/temp_results.txt" "$out/motif_output.txt"
    rm -rf "${work:?}"
}

# ---- output directories -------------------------------------------------------

# Empty an output directory before a run, but only one made here and without an input in it.
fresh_dir() {  # <dir> [input ...]
    local dir=${1:?} f
    shift
    if [[ -e $dir ]]; then
        [[ -d $dir ]] || die "output path is not a directory: $dir"
        if [[ -n $(ls -A "$dir") && ! -e $dir/.pmet-output ]]; then
            die "refusing to overwrite $dir: it is not empty and was not made by PMET"
        fi
        for f in "$@"; do
            [[ ! -e $f || $(cd "$(dirname "$f")" && pwd -P)/ != "$(cd "$dir" && pwd -P)"/* ]] ||
                die "$f lies in $dir, which is emptied first: choose another -o"
        done
        rm -rf "${dir:?}"
    fi
    mkdir -p "$dir"
    : > "$dir/.pmet-output"
}

# ---- results ------------------------------------------------------------------

# Plots are derived: a failure here never fails the run.
draw_heatmaps() {  # <motif_output.txt> <plot_dir>
    if ! python3 -c "import matplotlib, pandas" >/dev/null 2>&1; then
        log "matplotlib / pandas not installed: no heatmaps"
    elif ! python3 scripts/plotting/heatmaps.py "$1" "$2"; then
        log "heatmap rendering failed; motif_output.txt is unaffected"
    fi
}

# Plots, then run.json: what was run, on which inputs, and what came out.
# The last line printed is the result summary.
finish_pairing() {  # <workflow> <index_dir> <pairing_dir> [key=value | input:key=path ...]
    local workflow=$1 index=$2 out=$3
    shift 3
    draw_heatmaps "$out/motif_output.txt" "$out/plot"
    python3 scripts/workflows/run_record.py "$workflow" "$index" "$out" run_seconds="$SECONDS" "$@"
}
