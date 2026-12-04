# Workflows

Four pipelines and a sweep, run as `./pmet <command>` (the scripts are in `scripts/workflows/`). Each lists its options with `-h`.

| Command | Question it answers | Index built from |
| --- | --- | --- |
| `promoter` | which motif pairs are enriched in the promoters of my gene clusters? | genome + GFF3 or GTF |
| `intervals` | the same for arbitrary sequences (ATAC / ChIP peaks) | FASTA of the intervals |
| `elements` | the same for mRNA, exon, CDS or UTR sequences | genome + GFF3 or GTF |
| `pair` | the same question against an index that already exists | — |
| `sweep` | how do results change with promoter length, hit cap or universe size? | genome + GFF3 or GTF |

## Stages

1. **Index** (homotypic): extract sequences, scan every motif, keep the best hits and set a binomial threshold per motif.
2. **Pair** (heterotypic): for every cluster and motif pair, test whether genes carrying both motifs are over-represented (hypergeometric), after removing overlapping hits that share too much information content.
3. **Report**: plots and `run.json`.

## Output

```text
<run>/indexing/   universe.txt, promoter_lengths.txt, binomial_thresholds.txt, IC.txt, fimohits/
<run>/pairing/    motif_output.txt      one row per cluster and motif pair
                  genes_used_PMET.txt   gene rows found in the index
                  genes_not_found.txt   gene rows that were not
                  run.json              parameters, input checksums, counts, run time, version
                  pmet.log              engine log
                  plot/                 heatmap.png, heatmap_overlap*.png, histogram/
```

Each motif keeps at most a fifth of the promoters, elements or intervals: with fewer than `-n`, every motif would match all of them and no pair could be enriched. `run.json` records the number used. `intervals` also leaves out intervals with fewer than 20 known bases.

`elements` writes one `pairing/<gene list>/` per list. Command-line runs default to `results/cli/<workflow>/`; `-o` changes that; the web application writes the same two folders under `results/app/<task id>/`.

The index format is specified in [methods/homotypic-contract.md](methods/homotypic-contract.md), promoter extraction in [methods/promoter-extraction.md](methods/promoter-extraction.md), and the statistics in [methods/pmet.md](methods/pmet.md).

## Element types

![What each element type indexes](figures/gff3-element-options-en.svg)

`-S longest` takes, per gene, the isoform with the greatest total element length; `-S merged` takes the union over isoforms. With `longest`, `-e mRNA` runs from the first to the last CDS base, introns included, and `-U` gives the whole transcript; `merged` always uses whole transcripts.

A gene's fragments are joined into one sequence, separated by an N that no motif hit can span, so a gene is scored once however many exons it has. Genes with under 30 known bases of the element are dropped. Where an annotation has no UTR rows (NCBI), UTRs are worked out from the exons and CDS.

Only transcripts with a CDS count, so the background is protein-coding genes. If your lists hold non-coding genes, `-e exon -N` uses every gene. `transcript` rows, as in GENCODE, are read as mRNA rows; GTF files work too. Ensembl gene ids in a list match with or without their version. Sequence shared by overlapping genes is kept in each of them; in TAIR10 that affects 22% of genes for `exon` and 2% for `CDS`.
