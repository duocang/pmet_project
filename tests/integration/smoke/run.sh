#!/usr/bin/env bash
# Smoke tests for behavior-preserving invariants in the PMET pipeline.
#
# Designed to be cheap (< 1s wall) and to run on the same `bedtools` /
# `samtools` versions the pipeline scripts use. Each test prints PASS/FAIL
# and the harness exits non-zero if any test fails.

set -uo pipefail

script_dir=$(cd -- "$(dirname "$0")" && pwd)
# script_dir is tests/integration/smoke/, so repo root is three up.
repo_root=$(cd -- "$script_dir/../../.." && pwd)
cd "$script_dir"

# Per-suite log dir under results/tests/ so verbose stderr from the
# heavier checks (TAIR10 strand re-run, heatmap consistency report) is
# co-located with every other gitignored test artefact and survives
# across reboots — `/tmp` gets cleaned by macOS, and the FAIL path below
# tells the user "see <log>" for the full picture.
log_dir="$repo_root/results/tests/smoke"
mkdir -p "$log_dir"

failed=0
section() { printf '\n[smoke] %s\n' "$1"; }
pass()    { printf '  PASS  %s\n' "$1"; }
fail()    { printf '  FAIL  %s\n' "$1"; failed=$((failed + 1)); }

# ---------------------------------------------------------------------------
# Test 1: bedtools getfasta with -s reverse-complements minus-strand entries.
# This guards against the perf-params pipeline regressing to the
# strand-unaware extraction that produced wrong promoter sequences for
# minus-strand genes.
# ---------------------------------------------------------------------------
section "bedtools getfasta strand-awareness (P0 strand fix)"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

cp fixtures/strand_minigenome.fa "$tmp/genome.fa"
cp fixtures/strand_promoters.bed "$tmp/promoters.bed"

# Without -s: extracts literal + strand sequence regardless of BED column 6.
bedtools getfasta -fi "$tmp/genome.fa" -bed "$tmp/promoters.bed" \
    -name -fo "$tmp/no_strand.fa" 2>/dev/null

# With -s: reverse-complements - strand entries.
bedtools getfasta -fi "$tmp/genome.fa" -bed "$tmp/promoters.bed" \
    -name -s -fo "$tmp/with_strand.fa" 2>/dev/null

# Strip bedtools' header suffix to keep names predictable.
sed -e 's/::.*//g' "$tmp/no_strand.fa"   > "$tmp/no_strand_clean.fa"
sed -e 's/::.*//g' "$tmp/with_strand.fa" > "$tmp/with_strand_clean.fa"

get_seq() {
    awk -v want=">$1" '
        $0 == want { capture = 1; next }
        /^>/        { capture = 0 }
        capture     { printf "%s", $0 }
        END         { printf "\n" }
    ' "$2"
}

plus_no=$(get_seq gene_plus  "$tmp/no_strand_clean.fa")
plus_s=$(get_seq  gene_plus  "$tmp/with_strand_clean.fa")
minus_no=$(get_seq gene_minus "$tmp/no_strand_clean.fa")
minus_s=$(get_seq  gene_minus "$tmp/with_strand_clean.fa")

# Plus strand: -s is a no-op, sequence must match.
if [[ "$plus_no" == "$plus_s" ]]; then
    pass "+ strand sequence unchanged by -s ($plus_s)"
else
    fail "+ strand sequence changed by -s: '$plus_no' vs '$plus_s'"
fi

# Minus strand: with -s must be the reverse complement of without -s.
rc=$(printf '%s' "$minus_no" | tr 'ACGTacgt' 'TGCAtgca' | rev)
if [[ "$minus_s" == "$rc" ]]; then
    pass "- strand sequence reverse-complemented by -s ($minus_no -> $minus_s)"
else
    fail "- strand expected RC '$rc' but got '$minus_s'"
fi

# And the two extractions must actually differ (i.e. our fixture is non-palindromic).
if [[ "$minus_no" != "$minus_s" ]]; then
    pass "- strand fixture is non-palindromic"
else
    fail "- strand fixture is palindromic — test cannot detect the strand bug"
fi

# ---------------------------------------------------------------------------
# Test 2: build_promoters.py invokes bedtools getfasta with -s.
# Static check — keeps the P0 strand fix visible. The `bedtools getfasta`
# call lives in build_promoters.py; it is shared by promoter.sh,
# pair.sh, and the perf-params pipeline by construction.
# ---------------------------------------------------------------------------
section "build_promoters.py invokes bedtools getfasta with -s"

bp="$repo_root/scripts/indexing/build_promoters.py"
if [[ ! -f "$bp" ]]; then
    fail "build_promoters.py not found at $bp"
else
    # Window around the single getfasta call: 1 line before, 8 after.
    # Look for `"-s"` anywhere in that window. The file has only one
    # `bedtools getfasta` invocation, so this is unambiguous.
    if grep -A 8 '"getfasta"' "$bp" | grep -q '"-s"'; then
        pass "build_promoters.py bedtools getfasta call includes -s"
    else
        fail "build_promoters.py bedtools getfasta call missing -s — minus-strand promoters will be wrong"
    fi
fi

# ---------------------------------------------------------------------------
# Test 3: genome and annotation must use the same chromosome names, or the
# run indexes nothing while appearing to succeed.
# ---------------------------------------------------------------------------
section "chromosome-name preflight"

for name in promoter.sh elements.sh; do
    if grep -q '^check_chromosomes ' "$repo_root/scripts/workflows/$name"; then
        pass "$name runs the chromosome-name preflight"
    else
        fail "$name does not check chromosome names"
    fi
done

chr_tmp=$(mktemp -d)
printf '##gff-version 3\nChr1\tTAIR10\tgene\t1\t10\t.\t+\t.\tID=fake\n' > "$chr_tmp/anno.gff3"
printf '>1\nACGT\n' > "$chr_tmp/genome.fa"
if (source "$repo_root/scripts/workflows/common.sh"; check_chromosomes "$chr_tmp/genome.fa" "$chr_tmp/anno.gff3") >/dev/null 2>&1; then
    fail "a Chr1 / 1 mismatch was not caught"
else
    pass "a Chr1 / 1 mismatch is rejected"
fi
rm -rf "${chr_tmp:?}"

# ---------------------------------------------------------------------------
# Test 5: assess_integrity.py resolves split promoters even when same-gene
# fragments are not adjacent after sortBed (P1-2 regression guard).
# ---------------------------------------------------------------------------
section "assess_integrity.py handles non-adjacent split fragments"

# The script imports numpy + pandas. Bare python3 on CI doesn't have
# them; SKIP cleanly rather than masquerade as a real failure.
if ! python3 -c "import numpy, pandas" >/dev/null 2>&1; then
    printf '  SKIP  numpy / pandas not installed (pip install numpy pandas to enable)\n'
    # fall through to the next section — bash trap on EXIT cleans the
    # tmpdir we never created.
    :
else

ai_tmp=$(mktemp -d)
cat > "$ai_tmp/promoters.bed" <<'BED'
chr1	1000	1500	GENE_X	1	+
chr1	1600	1900	GENE_Y	1	+
chr1	1700	2000	GENE_X	1	+
chr1	3000	3300	GENE_Z	1	-
chr1	3500	3600	GENE_W	1	+
chr1	3800	4000	GENE_Z	1	-
BED

if python3 "$repo_root/scripts/indexing/assess_integrity.py" "$ai_tmp/promoters.bed" \
        > "$ai_tmp/run.log" 2>&1; then
    # Expectation: GENE_X collapses to its right (TSS-side) fragment 1700-2000;
    # GENE_Z collapses to its left (TSS-side) fragment 3000-3300; GENE_Y, GENE_W
    # untouched. Final BED has 4 rows.
    expected=$(printf 'chr1\t1600\t1900\tGENE_Y\t1\t+\nchr1\t1700\t2000\tGENE_X\t1\t+\nchr1\t3000\t3300\tGENE_Z\t1\t-\nchr1\t3500\t3600\tGENE_W\t1\t+\n')
    actual=$(cat "$ai_tmp/promoters.bed")
    if [[ "$actual" == "$expected" ]]; then
        pass "non-adjacent same-gene fragments resolved (GENE_X, GENE_Z)"
    else
        fail "non-adjacent fragment resolution mismatch"
        printf 'expected:\n%s\nactual:\n%s\n' "$expected" "$actual" >&2
    fi
else
    fail "assess_integrity.py exited non-zero: $(cat "$ai_tmp/run.log")"
fi
rm -rf "$ai_tmp"

fi   # numpy/pandas present

# ---------------------------------------------------------------------------
# Test 6: real-data strand extraction (TAIR10). Skipped if data missing.
# ---------------------------------------------------------------------------
section "real-data strand extraction (TAIR10)"

if [[ -s "$repo_root/data/reference/TAIR10.fasta" && -s "$repo_root/data/reference/TAIR10.gff3" ]]; then
    strand_log="$log_dir/strand_real.log"
    if bash "$script_dir/../scripts/run_strand_realdata.sh" > "$strand_log" 2>&1; then
        pass "TAIR10 promoter FASTA: + strand unchanged, - strand reverse-complemented by -s"
    else
        fail "real-data strand check failed (see $strand_log)"
    fi
else
    printf '  SKIP  TAIR10 inputs not present\n'
fi

# ---------------------------------------------------------------------------

if (( failed == 0 )); then
    printf '\n[smoke] all checks passed\n'
    exit 0
else
    printf '\n[smoke] %d check(s) failed\n' "$failed"
    exit 1
fi
