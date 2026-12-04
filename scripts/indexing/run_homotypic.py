#!/usr/bin/env python3
"""Run the homotypic stage of a promoter PMET pipeline end-to-end.

Composes the existing helpers in `scripts/indexing/` and the
`build/pmet_index` binary into a single Python entrypoint.
Pipelines 03 and 08 use this for their entire stage A; the bash entry
script then only orchestrates configuration and the heterotypic +
heatmap stages.

Inputs:
    --genome PATH           genome FASTA
    --anno PATH             GFF3 annotation
    --meme PATH             MEME motif file
    --output-dir PATH       homotypic output directory
    --length INT            promoter flank length
    --gap INT               TSS-proximal gap (0 = none)
    --maxk INT --topn INT   FIMO --topk / --topn
    --fimothresh FLOAT      FIMO --thresh
    --overlap {AllowOverlap,NoOverlap}
    --utr {Yes,No}
    --gff3-id-key STR       attribute key (e.g. 'gene_id=' or 'ID=gene:')
    --threads INT           number of parallel FIMO batches
    [--poisson]             pass --poisson to pmet_index
    [--keep-intermediate]   retain intermediate files for debugging

Output (canonical homotypic_dir contract — see docs/methods/homotypic-contract.md):
    promoter_lengths.txt
    binomial_thresholds.txt
    IC.txt
    universe.txt
    fimohits/<motif>.bin

Needs build/pmet_index.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

from top_n import top_n

PY_DIR = Path(__file__).resolve().parent
REPO_ROOT = PY_DIR.parent.parent


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    """Run a command, raising on non-zero exit."""
    return subprocess.run(cmd, check=True, **kwargs)


def step(label: str) -> None:
    print(f"   [{label}]", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run a promoter pipeline's homotypic stage end-to-end."
    )
    parser.add_argument("--genome", type=Path, required=True)
    parser.add_argument("--anno", type=Path, required=True)
    parser.add_argument("--meme", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--length", type=int, required=True)
    parser.add_argument("--gap", type=int, default=0)
    parser.add_argument("--maxk", type=int, required=True)
    parser.add_argument("--topn", type=int, required=True)
    parser.add_argument("--fimothresh", type=float, required=True)
    parser.add_argument("--overlap",
                        choices=("AllowOverlap", "NoOverlap"),
                        default="AllowOverlap")
    parser.add_argument("--utr", choices=("Yes", "No"), default="No")
    parser.add_argument("--gff3-id-key", default="gene_id=")
    parser.add_argument(
        "--gene-features",
        choices=("all", "strict"),
        default="all",
        help="Genes given a promoter: every row type ending in 'gene', or only 'gene'. "
             "Every gene row limits its neighbours either way.",
    )
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--poisson", action="store_true")
    parser.add_argument("--keep-intermediate", action="store_true")
    parser.add_argument(
        "--bin-index",
        type=Path,
        default=REPO_ROOT / "build" / "pmet_index",
        help="Path to the pmet_index binary.",
    )
    args = parser.parse_args()

    out = args.output_dir
    out.mkdir(parents=True, exist_ok=True)

    promoters_fa = out / "promoters.fa"
    promoters_bg = out / "promoters.bg"
    universe_txt = out / "universe.txt"
    lengths_txt = out / "promoter_lengths.txt"
    ic_txt = out / "IC.txt"
    fimohits_dir = out / "fimohits"

    # ---- 1. Promoters ----
    step(f"1. Extracting promoters (length={args.length}, gap={args.gap})")
    run([
        "python3", str(PY_DIR / "build_promoters.py"),
        "--genome", str(args.genome), "--gff3", str(args.anno), "--out-dir", str(out),
        "--length", str(args.length), "--gap", str(args.gap),
        "--overlap", args.overlap, "--utr", args.utr,
        "--id-key", args.gff3_id_key, "--gene-features", args.gene_features,
    ])
    with promoters_bg.open("w") as fh:
        run(["python3", str(PY_DIR / "background.py"), str(promoters_fa)], stdout=fh)

    # ---- 2. IC ----
    step("2. Computing IC (per-motif)")
    run([
        "python3", str(PY_DIR / "calculate_ic_from_meme.py"),
        str(args.meme), str(ic_txt),
    ])

    # ---- 3. Motif scan and homotypic index via pmet_index ----
    # Upper-case MOTIF header lines so motif ids are consistent with the IC
    # helper (which also upper-cases the MOTIF header before extracting the id)
    # — pmet_pairing joins fimohits ↔ IC ↔ binomial_thresholds by motif id.
    meme_upper = out / "meme_upper.meme"
    nummotifs = 0
    with args.meme.open() as src, meme_upper.open("w") as dst:
        for line in src:
            if line.startswith("MOTIF"):
                nummotifs += 1
                dst.write(line.upper())
            else:
                dst.write(line)
    if nummotifs <= 0:
        print("error: MEME file has no motifs", file=sys.stderr)
        return 1
    step(f"3. Scanning and indexing ({nummotifs} motifs, "
         f"{args.threads} threads)")
    fimohits_dir.mkdir(parents=True, exist_ok=True)

    poisson_args = ["--poisson"] if args.poisson else []
    # Pairing must re-score with the same tail model; run_pairing looks for this.
    poisson_marker = out / "poisson_model"
    if args.poisson:
        poisson_marker.write_text("binomial_thresholds.txt holds Poisson tails\n")
    else:
        poisson_marker.unlink(missing_ok=True)
    index_env = {**os.environ, "OMP_NUM_THREADS": str(args.threads)}
    run(
        [
            str(args.bin_index),
            *poisson_args,
            "--no-qvalue", "--text",
            "--thresh", str(args.fimothresh),
            "--verbosity", "1",
            "--bgfile", str(promoters_bg),
            "--topn", str(top_n(args.topn, universe_txt)),
            "--topk", str(args.maxk),
            "--oc", str(out),
            str(meme_upper), str(promoters_fa), str(lengths_txt),
        ],
        env=index_env,
    )

    # ---- 4. One hit file per motif that has hits ----
    fimohits_files = [p for p in fimohits_dir.iterdir() if p.suffix == ".bin"]
    empty = [p for p in fimohits_files if p.stat().st_size == 0]
    if empty:
        print(
            f"        WARNING: {len(empty)} empty fimohit file(s)",
            file=sys.stderr,
        )
    if not fimohits_files:
        print(f"error: no motif has a hit at p <= {args.fimothresh}", file=sys.stderr)
        return 1
    if len(fimohits_files) < nummotifs:
        print(f"        {nummotifs - len(fimohits_files)} motif(s) without a hit at p <= {args.fimothresh} are left out")

    # ---- 5. Contract validation ----
    step("5. Validating homotypic contract")
    run([
        "python3", str(PY_DIR / "check_homotypic_contract.py"),
        str(out),
    ])

    # ---- 6. Cleanup intermediates ----
    if not args.keep_intermediate:
        for relpath in (
            "meme_upper.meme", "promoters.bed", "promoters.bg", "promoters.fa",
        ):
            target = out / relpath
            target.unlink(missing_ok=True)

    gene_count = sum(1 for _ in universe_txt.open())
    print(
        f"   Homotypic done — {nummotifs} motifs, {gene_count} genes "
        f"in universe."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
