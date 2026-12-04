#!/usr/bin/env bash
# Download the data PMET expects. Safe to re-run: files already present are
# skipped, and nothing appears under its final name until it is complete.
#   data/reference/TAIR10.{fasta,gff3}   (Ensembl Plants release 56)
#   data/precomputed_indexes/<species>/  (Zenodo 8435321, about 16 GB)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
    cat <<'EOF'
Usage: fetch_data.sh [--reference] [species ...]

  --reference   only the TAIR10 reference
  species       only these pre-computed indexes, e.g. Brachypodium_distachyon
  (no argument) the reference and every pre-computed index
EOF
}

reference_only= wanted=()
for arg in "$@"; do
    case $arg in
        --reference) reference_only=1 ;;
        -h|--help) usage; exit 0 ;;
        -*) usage >&2; exit 2 ;;
        *) wanted+=("$arg") ;;
    esac
done

urls=(
    "https://zenodo.org/record/8435321/files/Arabidopsis_thaliana.tar.gz"
    "https://zenodo.org/record/8435321/files/Brachypodium_distachyon.tar.gz"
    "https://zenodo.org/record/8435321/files/Brassica_napus.tar.gz"
    "https://zenodo.org/record/8435321/files/Glycine_max.tar.gz"
    "https://zenodo.org/record/8435321/files/Hordeum_vulgare_goldenpromise.tar.gz"
    "https://zenodo.org/record/8435321/files/Hordeum_vulgare_Morex_V3.tar.gz"
    "https://zenodo.org/record/8435321/files/Hordeum_vulgare_R1.tar.gz"
    "https://zenodo.org/record/8435321/files/Hordeum_vulgare_v082214v1.tar.gz"
    "https://zenodo.org/record/8435321/files/Medicago_truncatula.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_indica_9311.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_indica_IR8.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_indica_MH63.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_indica_ZS97.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_japonica_Ensembl.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_japonica_Kitaake.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_japonica_Nipponbare.tar.gz"
    "https://zenodo.org/record/8435321/files/Oryza_sativa_japonica_V7.1.tar.gz"
    "https://zenodo.org/record/8435321/files/Solanum_lycopersicum.tar.gz"
    "https://zenodo.org/record/8435321/files/Solanum_tuberosum.tar.gz"
    "https://zenodo.org/record/8435321/files/Triticum_aestivum.tar.gz"
    "https://zenodo.org/record/8435321/files/Zea_mays.tar.gz"
)
for species in ${wanted[@]+"${wanted[@]}"}; do
    if [[ " ${urls[*]} " != *"/$species.tar.gz "* ]]; then
        echo "error: unknown species: $species" >&2
        printf '  %s\n' "${urls[@]##*/}" | sed 's/\.tar\.gz$//' >&2
        exit 2
    fi
done

REF_DIR="data/reference"
INDEX_DIR="data/precomputed_indexes"

# Staging root for in-flight downloads and extractions. Lives next to
# (NOT inside) INDEX_DIR for two reasons:
#   1. The web backend's species scan iterates `precomputed_indexes/*`
#      and treats every directory it finds as an available species (see
#      apps/pmet_backend/api/routes/indexing.py). Putting partial state
#      anywhere under INDEX_DIR would expose half-extracted species in
#      the submit-page dropdown.
#   2. Same filesystem as INDEX_DIR, so the final `mv` to publish a
#      finished species is an atomic rename(2) rather than a copy.
STAGING_ROOT="data/.precomputed_indexes_staging"

mkdir -p "$REF_DIR" "$INDEX_DIR"

# Two cleanup hooks ensure the staging root is never left lying around:
#   1. Wipe on entry — clears anything left behind by a previous run that
#      was killed before its EXIT trap could fire (e.g. kill -9, OOM,
#      power loss). Without this, leftover staging would just accumulate.
#   2. Wipe on EXIT — bash runs EXIT traps on every exit path, including
#      normal completion, errexit failures, Ctrl+C (SIGINT) and SIGTERM,
#      so a single trap handles all the "graceful" cleanup cases.
rm -rf "${STAGING_ROOT:?}"
mkdir -p "$STAGING_ROOT"
trap 'rm -rf "${STAGING_ROOT:?}"; rm -f "${REF_DIR:?}"/*.partial' EXIT

log() { printf '\n>>> %s\n' "$*"; }

# ---- TAIR10 reference ----
rm -f "${REF_DIR:?}"/*.partial
fetch_if_missing() {
    local url="$1"
    local dest="$2"
    local gz_tmp="$dest.gz.partial"
    local out_tmp="$dest.partial"

    if [[ -s "$dest" ]]; then
        echo "Found $(basename "$dest")"
        return
    fi

    echo "Downloading $(basename "$dest")..."
    # Stage the .gz next to the destination (same filesystem) so the
    # subsequent mv is a true atomic rename. curl --fail makes HTTP
    # errors (404, 504, ...) propagate as a non-zero exit.
    curl -L --fail --retry 3 "$url" -o "$gz_tmp"

    # Decompress into a sibling .partial file rather than directly onto
    # $dest. If gunzip is killed mid-write, the corrupt output stays as
    # `$dest.partial` (cleaned up by the trap) and `$dest` itself never
    # exists, so the next run's `[[ -s "$dest" ]]` check correctly
    # returns false and the file is re-fetched.
    gunzip -c "$gz_tmp" > "$out_tmp"

    # Atomic publish. After this line returns, $dest is fully readable.
    mv "$out_tmp" "$dest"
    rm -f "${gz_tmp:?}"
    echo "Saved $(basename "$dest")"
}

fetch_if_missing "https://ftp.ensemblgenomes.ebi.ac.uk/pub/plants/release-56/fasta/arabidopsis_thaliana/dna/Arabidopsis_thaliana.TAIR10.dna.toplevel.fa.gz" "$REF_DIR/TAIR10.fasta"
fetch_if_missing "https://ftp.ensemblgenomes.ebi.ac.uk/pub/plants/release-56/gff3/arabidopsis_thaliana/Arabidopsis_thaliana.TAIR10.56.gff3.gz" "$REF_DIR/TAIR10.gff3"

[[ -z $reference_only ]] || exit 0

# ---- Pre-computed PMET indexing archives (Zenodo) ----

failed=()
for url in "${urls[@]}"; do
    species=$(basename "$url" .tar.gz)
    if (( ${#wanted[@]} )) && [[ " ${wanted[*]} " != *" $species "* ]]; then continue; fi
    if [[ -d "$INDEX_DIR/$species" ]]; then
        log "Already have indexing for ${species//_/ }, skipping"
        continue
    fi
    log "Downloading indexing for ${species//_/ }"

    # Per-species staging dir. Both the .tar.gz and the extracted tree
    # live here while the work is in flight, so a single `rm -rf` wipes
    # everything for this species regardless of which step failed.
    # mktemp's random suffix prevents collisions if a previous run's
    # cleanup somehow missed this species' staging dir.
    staging=$(mktemp -d "$STAGING_ROOT/${species}.XXXXXX")
    tarball="$staging/$species.tar.gz"

    # Don't let one species' network/tar failure abort the whole batch;
    # collect the names and report at the end so the user knows what to
    # retry. INDEX_DIR is left untouched on failure — there is no partial
    # state to clean up there because we only publish on full success.
    if ! curl -fL --progress-bar "$url" -o "$tarball"; then
        log "Download failed for ${species//_/ }"
        rm -rf "${staging:?}"
        failed+=("$species")
        continue
    fi
    if ! tar -xzf "$tarball" -C "$staging"; then
        log "Extraction failed for ${species//_/ }"
        rm -rf "${staging:?}"
        failed+=("$species")
        continue
    fi
    # Defensive: every Zenodo tarball in this list extracts a top-level
    # `<species>/` directory. If a future tarball has a different layout
    # we want to know up front rather than silently producing nothing.
    if [[ ! -d "$staging/$species" ]]; then
        log "Tarball did not contain expected directory '$species/' for ${species//_/ }"
        rm -rf "${staging:?}"
        failed+=("$species")
        continue
    fi

    # Atomic publish: on the same filesystem, `mv` is a single rename(2)
    # syscall, so the species directory either appears complete under
    # INDEX_DIR or not at all. This is what keeps the app from ever
    # observing a half-built species, even if the script is killed
    # immediately after this line.
    if ! mv "$staging/$species" "$INDEX_DIR/$species"; then
        log "Failed to publish ${species//_/ } into $INDEX_DIR"
        rm -rf "${staging:?}"
        failed+=("$species")
        continue
    fi
    rm -rf "${staging:?}"
done

if (( ${#failed[@]} > 0 )); then
    log "Done with errors. Failed species: ${failed[*]}"
    log "Re-run the script to retry. Files under $REF_DIR/ and $INDEX_DIR/"
    exit 1
fi

log "Done. Files under $REF_DIR/ and $INDEX_DIR/"
