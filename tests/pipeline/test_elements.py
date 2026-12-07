#!/usr/bin/env python3
"""Element extraction: one sequence per gene, from that gene's own annotation."""

from __future__ import annotations

import gzip
import json
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
GENOME = "".join(random.Random(1).choices("ACGT", k=9000))


def dna(start: int, end: int) -> str:
    """Plus-strand bases start..end, GFF3 coordinates."""
    return GENOME[start - 1:end]


def revcomp(seq: str) -> str:
    return seq[::-1].translate(str.maketrans("ACGT", "TGCA"))


def transcript(gene: str, name: str, strand: str, span, **features) -> list[str]:
    def row(kind, start, end, attrs):
        return f"1\tx\t{kind}\t{start}\t{end}\t.\t{strand}\t.\t{attrs}"
    rows = [row("mRNA", *span, f"ID=transcript:{name};Parent=gene:{gene}")]
    for kind, intervals in features.items():
        rows += [row(kind, s, e, f"Parent=transcript:{name}") for s, e in intervals]
    return rows


class ElementTests(unittest.TestCase):
    def run_script(self, rows: list[str], *options: str, genome: str = ""):
        tmp = Path(tempfile.mkdtemp())
        wrapped = "\n".join(GENOME[i:i + 60] for i in range(0, len(GENOME), 60))
        (tmp / "g.fa").write_text(genome or f">1 a description\n{wrapped}\n")
        (tmp / "a.gff3").write_bytes(("##gff-version 3\n" + "\n".join(rows) + "\n").encode("latin-1"))
        return tmp, subprocess.run(
            [sys.executable, str(REPO / "scripts/indexing/build_elements.py"), "--genome", str(tmp / "g.fa"),
             "--gff3", str(tmp / "a.gff3"), "--out-dir", str(tmp), *options], capture_output=True, text=True)

    def build(self, rows: list[str], *options: str, genome: str = "") -> dict[str, str]:
        tmp, done = self.run_script(rows, *options, genome=genome)
        self.assertEqual(done.returncode, 0, done.stderr)
        records = (tmp / "promoter.fa").read_text().split(">")[1:]
        found = dict(r.rstrip("\n").split("\n") for r in records)
        self.assertEqual((tmp / "universe.txt").read_text().split(), list(found))
        self.assertEqual(dict(l.split("\t") for l in (tmp / "promoter_lengths.txt").read_text().splitlines()),
                         {g: str(len(s)) for g, s in found.items()})
        return found

    def test_fragments_join_into_one_sequence_per_gene(self):
        rows = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1100), (1301, 1400)])
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1100) + "N" + dna(1301, 1400)})

    def test_minus_strand_reads_in_transcript_order(self):
        rows = transcript("B", "B.1", "-", (1001, 1400), exon=[(1001, 1100), (1301, 1400)])
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"),
                         {"B": revcomp(dna(1301, 1400)) + "N" + revcomp(dna(1001, 1100))})

    def test_mrna_body_runs_from_first_to_last_cds_base(self):
        # A's 5' UTR holds an intron; B's 3' UTR lies inside A's coding region.
        rows = transcript("A", "A.1", "+", (1001, 2800), CDS=[(1401, 1600), (1701, 2500)],
                          five_prime_UTR=[(1001, 1100), (1301, 1400)], three_prime_UTR=[(2501, 2800)])
        rows += transcript("B", "B.1", "-", (2301, 4000), CDS=[(2701, 3800)],
                           five_prime_UTR=[(3801, 4000)], three_prime_UTR=[(2301, 2700)])
        self.assertEqual(self.build(rows, "--element", "mRNA"),
                         {"A": dna(1401, 2500), "B": revcomp(dna(2701, 3800))})

    def test_keep_utr_gives_the_whole_transcript(self):
        rows = transcript("A", "A.1", "+", (1001, 2800), CDS=[(1401, 2500)])
        self.assertEqual(self.build(rows, "--element", "mRNA", "--keep-utr"), {"A": dna(1001, 2800)})

    def test_longest_compares_summed_length_and_merged_takes_the_union(self):
        rows = transcript("A", "A.1", "+", (1001, 2000), exon=[(1001, 1300), (1701, 2000)])
        rows += transcript("A", "A.2", "+", (1001, 1500), exon=[(1001, 1500)])
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1300) + "N" + dna(1701, 2000)})
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding", "--strategy", "merged"),
                         {"A": dna(1001, 1500) + "N" + dna(1701, 2000)})

    def test_overlapping_rows_of_one_transcript_count_once(self):
        # Ribosomal slippage: the second CDS row starts on the last base of the first.
        rows = transcript("A", "A.1", "+", (1001, 1400), CDS=[(1001, 1100), (1100, 1400)])
        for strategy in ("longest", "merged"):
            self.assertEqual(self.build(rows, "--element", "CDS", "--strategy", strategy), {"A": dna(1001, 1400)})

    def test_short_exons_stay_and_genes_under_30_bp_go(self):
        rows = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1012), (1301, 1400)])
        rows += transcript("B", "B.1", "+", (3001, 3020), exon=[(3001, 3020)])
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1012) + "N" + dna(1301, 1400)})

    def test_mrna_takes_the_longest_coding_isoform(self):
        rows = transcript("A", "A.1", "+", (1001, 2800))
        rows += transcript("A", "A.2", "+", (1001, 2000), CDS=[(1401, 1600)])
        self.assertEqual(self.build(rows, "--element", "mRNA"), {"A": dna(1401, 1600)})

    def test_mrna_without_utrs_takes_the_isoform_with_the_longest_coding_span(self):
        # A.1 is the longer transcript, but nearly all of it is UTR.
        rows = transcript("A", "A.1", "+", (1001, 5000), CDS=[(1101, 1200)])
        rows += transcript("A", "A.2", "+", (1001, 3000), CDS=[(1101, 2900)])
        self.assertEqual(self.build(rows, "--element", "mRNA"), {"A": dna(1101, 2900)})
        self.assertEqual(self.build(rows, "--element", "mRNA", "--keep-utr"), {"A": dna(1001, 5000)})

    def test_utrs_missing_from_the_annotation_come_from_exons_and_cds(self):
        for strand, first, last in (("+", "five_prime_UTR", "three_prime_UTR"),
                                    ("-", "three_prime_UTR", "five_prime_UTR")):
            rows = transcript("A", "A.1", strand, (1001, 2000), exon=[(1001, 1100), (1301, 1500), (1701, 2000)],
                              CDS=[(1351, 1500), (1701, 1800)])
            rows += transcript("B", "B.1", strand, (4001, 4400), exon=[(4001, 4400)])       # non-coding
            # One annotated UTR elsewhere must not switch the others off.
            rows += transcript("C", "C.1", strand, (6001, 6400), CDS=[(6101, 6300)],
                               **{first: [(6001, 6100)], last: [(6301, 6400)]})
            low = [dna(1001, 1100), dna(1301, 1350)]
            pieces = low if strand == "+" else [revcomp(p) for p in reversed(low)]
            whole = dna if strand == "+" else lambda *ends: revcomp(dna(*ends))
            self.assertEqual(self.build(rows, "--element", first), {"A": "N".join(pieces), "C": whole(6001, 6100)})
            self.assertEqual(self.build(rows, "--element", last), {"A": whole(1801, 2000), "C": whole(6301, 6400)})

    def test_feature_shared_by_two_transcripts(self):
        rows = transcript("A", "A.1", "+", (1001, 1400)) + transcript("B", "B.1", "+", (1001, 1400))
        rows.append("1\tx\texon\t1001\t1100\t.\t+\t.\tParent=transcript:A.1,transcript:B.1")
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1100), "B": dna(1001, 1100)})

    def test_only_coding_transcripts_count_unless_asked(self):
        rows = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1400)], CDS=[(1101, 1300)])
        rows += transcript("A", "A.2", "+", (1001, 1900), exon=[(1001, 1900)])      # longer, non-coding
        rows += transcript("B", "B.1", "+", (3001, 3400), exon=[(3001, 3400)])      # non-coding gene
        self.assertEqual(self.build(rows, "--element", "exon"), {"A": dna(1001, 1400)})
        self.assertEqual(self.build(rows, "--element", "exon", "--strategy", "merged"), {"A": dna(1001, 1400)})
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"),
                         {"A": dna(1001, 1900), "B": dna(3001, 3400)})

    def test_transcript_rows_are_mrnas_if_coding(self):
        # GENCODE: gene rows present. Others: none, the transcript names its gene.
        gene = "1\tx\tgene\t1001\t2000\t.\t+\t.\tID=ENSG01.7;gene_id=ENSG01.7"
        for owner, extra in (("Parent=ENSG01.7", [gene]), ("geneID=ENSG01.7", [])):
            rows = list(extra)
            for name, start, coding in (("T1.1", 1101, True), ("T2.1", 1001, True), ("T3.1", 901, False)):
                rows.append(f"1\tx\ttranscript\t{start}\t2000\t.\t+\t.\tID={name};{owner}")
                for kind in ("exon", "CDS")[:1 + coding]:
                    rows.append(f"1\tx\t{kind}\t{start}\t2000\t.\t+\t.\tParent={name}")
            for element in ("exon", "mRNA", "CDS"):
                self.assertEqual(self.build(rows, "--element", element), {"ENSG01.7": dna(1001, 2000)}, (owner, element))

    def test_gtf_gives_what_gff3_gives(self):
        # The GTF has no gene or transcript rows, and the stop codon is not in the CDS.
        ids = 'gene_id "A"; transcript_id "A.1";'
        gtf = [f"1\tx\t{kind}\t{start}\t{end}\t.\t+\t.\t{ids}" for kind, start, end in
               (("exon", 1001, 1500), ("exon", 1701, 2000), ("CDS", 1101, 1500), ("CDS", 1701, 1797),
                ("stop_codon", 1798, 1800))]
        path = Path(tempfile.mkdtemp()) / "a.gtf"
        path.write_text("\n".join(gtf) + "\n")
        done = subprocess.run(["bash", "-c", f"source scripts/workflows/common.sh; cat $(as_gff3 {path} {path}.gff3)"],
                              cwd=REPO, capture_output=True, text=True, check=True)
        gff3 = transcript("A", "A.1", "+", (1001, 2000), exon=[(1001, 1500), (1701, 2000)], CDS=[(1101, 1500), (1701, 1800)])
        for element in ("exon", "CDS", "mRNA", "three_prime_UTR", "five_prime_UTR"):
            expected = self.build(gff3, "--element", element)
            self.assertTrue(expected, element)
            self.assertEqual(self.build(done.stdout.splitlines(), "--element", element), expected, element)

    def test_gtf_whose_first_rows_carry_a_bare_id_is_still_a_gtf(self):
        # AUGUSTUS: "g1" and "g1.t1" on the gene and transcript rows, key-value pairs below them.
        path = Path(tempfile.mkdtemp()) / "a.gtf"
        path.write_text("1\tx\tgene\t1001\t1400\t.\t+\t.\tg1\n1\tx\ttranscript\t1001\t1400\t.\t+\t.\tg1.t1\n"
                        '1\tx\tCDS\t1001\t1400\t.\t+\t0\ttranscript_id "g1.t1"; gene_id "g1";\n')
        done = subprocess.run(["bash", "-c", f"source scripts/workflows/common.sh; cat $(as_gff3 {path} {path}.gff3)"],
                              cwd=REPO, capture_output=True, text=True, check=True)
        self.assertEqual(self.build(done.stdout.splitlines(), "--element", "CDS"), {"g1": dna(1001, 1400)})

    def test_gtf_ids_that_gff3_cannot_hold_stay_one_word(self):
        path = Path(tempfile.mkdtemp()) / "a.gtf"
        path.write_text('1\tx\texon\t1001\t1400\t.\t+\t.\tgene_id "G;1"; transcript_id "T 1";\n'
                        '1\tx\tCDS\t1001\t1400\t.\t+\t.\tgene_id "G;1"; transcript_id "T 1";\n')
        done = subprocess.run([sys.executable, "scripts/indexing/gtf_to_gff3.py", str(path)],
                              cwd=REPO, capture_output=True, text=True, check=True)
        self.assertEqual(self.build(done.stdout.splitlines(), "--element", "CDS"), {"G_1": dna(1001, 1400)})

    def test_gtf_gene_with_distant_copies_does_not_span_the_gap(self):
        path = Path(tempfile.mkdtemp()) / "a.gtf"
        path.write_text("".join(f'1\tx\texon\t{start}\t{start + 99}\t.\t-\t.\tgene_id "A"; transcript_id "A.{i}";\n'
                                for i, start in enumerate((100, 150, 9000))))
        done = subprocess.run([sys.executable, "scripts/indexing/gtf_to_gff3.py", str(path)],
                              cwd=REPO, capture_output=True, text=True, check=True)
        genes = [line.split("\t")[3:5] for line in done.stdout.splitlines() if "\tgene\t" in line]
        self.assertEqual(genes, [["9000", "9099"], ["100", "249"]])

    # ---- untidy input ----

    EXON = transcript("A", "A.1", "+", (1001, 1400), exon=[(1001, 1400)])

    def test_gtf_transcript_aligned_twice_is_two_places_not_one_long_gene(self):
        # RefSeq style: no gene rows, and one transcript id for both alignments. A gene row
        # from 1001 to 6200 would cover B and take its promoter.
        def copy(start, strand="+", chrom="1"):
            ids = 'gene_id "A"; transcript_id "NM_1";'
            return [f"{chrom}\tx\texon\t{start}\t{start + 99}\t.\t{strand}\t.\t{ids} exon_number \"1\";",
                    f"{chrom}\tx\tCDS\t{start}\t{start + 99}\t.\t{strand}\t.\t{ids} exon_number \"1\";",
                    f"{chrom}\tx\texon\t{start + 150}\t{start + 199}\t.\t{strand}\t.\t{ids} exon_number \"2\";",
                    f"{chrom}\tx\tCDS\t{start + 150}\t{start + 199}\t.\t{strand}\t.\t{ids} exon_number \"2\";"]
        for label, second in (("same strand", copy(6001)), ("other strand", copy(6001, "-")),
                              ("other sequence", copy(101, chrom="2"))):
            with self.subTest(label):
                path = Path(tempfile.mkdtemp()) / "a.gtf"
                path.write_text("\n".join(copy(1001) + second) + "\n")
                done = subprocess.run([sys.executable, "scripts/indexing/gtf_to_gff3.py", str(path)],
                                      cwd=REPO, capture_output=True, text=True, check=True)
                rows = [line.split("\t") for line in done.stdout.splitlines() if not line.startswith("#")]
                genes = sorted((r[0], int(r[3]), int(r[4])) for r in rows if r[2] == "gene")
                self.assertEqual(genes[0], ("1", 1001, 1200))
                self.assertEqual(len(genes), 2)
                # Only the first place is annotated further, as for a repeated gene row.
                parts = sorted((r[0], int(r[3])) for r in rows if r[2] in ("exon", "CDS"))
                self.assertEqual(parts, [("1", 1001), ("1", 1001), ("1", 1151), ("1", 1151)])
                self.assertIn("NM_1", done.stderr)

    def test_gtf_transcript_rows_of_two_alignments_start_two_copies(self):
        # UCSC style: each alignment has its own transcript row, which carries no exon_number.
        def copy(start):
            ids = 'gene_id "A"; transcript_id "NM_1";'
            return [f"1\tx\ttranscript\t{start}\t{start + 99}\t.\t+\t.\t{ids}",
                    f"1\tx\texon\t{start}\t{start + 99}\t.\t+\t.\t{ids} exon_number \"1\";",
                    f"1\tx\tCDS\t{start}\t{start + 99}\t.\t+\t.\t{ids} exon_number \"1\";"]
        path = Path(tempfile.mkdtemp()) / "a.gtf"
        path.write_text("\n".join(copy(1001) + copy(6001)) + "\n")
        done = subprocess.run([sys.executable, "scripts/indexing/gtf_to_gff3.py", str(path)],
                              cwd=REPO, capture_output=True, text=True, check=True)
        rows = [line.split("\t") for line in done.stdout.splitlines() if not line.startswith("#")]
        self.assertEqual(sorted((int(r[3]), int(r[4])) for r in rows if r[2] == "gene"), [(1001, 1100), (6001, 6100)])
        self.assertEqual([(int(r[3]), int(r[4])) for r in rows if r[2] == "transcript"], [(1001, 1100)])
        self.assertEqual(self.build(done.stdout.splitlines(), "--element", "mRNA", "--keep-utr"), {"A": dna(1001, 1100)})

    def test_a_name_used_in_two_places_is_not_joined_into_one_sequence(self):
        rows = (transcript("A", "A.1", "+", (1001, 1100), CDS=[(1001, 1100)])
                + [r.replace("1\tx", "2\tx", 1) for r in transcript("A", "A.2", "-", (201, 400), CDS=[(201, 400)])])
        genome = f">1\n{GENOME}\n>2\n{GENOME[::-1]}\n"
        for strategy in ("merged", "longest"):
            with self.subTest(strategy):
                tmp, done = self.run_script(rows, "--element", "CDS", "--strategy", strategy, genome=genome)
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual((tmp / "promoter.fa").read_text(), f">A\n{dna(1001, 1100)}\n")
                self.assertRegex(done.stdout, r"1 gene\(s\) annotated in more than one place.*: A")

    def test_a_name_used_twice_on_one_sequence_keeps_its_first_place(self):
        def locus(gene, rna, start, end):
            return [f"1\tx\tgene\t{start}\t{end}\t.\t+\t.\tID={gene};gene_id=D",
                    f"1\tx\tmRNA\t{start}\t{end}\t.\t+\t.\tID={rna};Parent={gene}",
                    f"1\tx\tCDS\t{start}\t{end}\t.\t+\t.\tParent={rna}"]
        apart = locus("g1", "t1", 1001, 1100) + locus("g2", "t2", 5001, 5900)
        overlapping = locus("g1", "t1", 1001, 1100) + locus("g2", "t2", 1051, 1300)
        for strategy in ("longest", "merged"):
            with self.subTest(strategy):
                tmp, done = self.run_script(apart, "--element", "CDS", "--strategy", strategy)
                self.assertEqual((tmp / "promoter.fa").read_text(), f">D\n{dna(1001, 1100)}\n")
                self.assertRegex(done.stdout, r"1 gene\(s\) annotated in more than one place.*: D")
        # Overlapping rows of one name are one gene, as for promoters.
        self.assertEqual(self.build(overlapping, "--element", "CDS", "--strategy", "merged"), {"D": dna(1001, 1300)})

    def test_genes_left_out_are_counted_by_reason(self):
        rows = (transcript("OK", "OK.1", "+", (1001, 1100), CDS=[(1001, 1100)])
                + transcript("SHORT", "S.1", "+", (2001, 2025), CDS=[(2001, 2025)])
                + transcript("PAST", "P.1", "+", (3001, 9100), CDS=[(3001, 3100), (9001, 9100)])
                + [r.replace("1\tx", "9\tx", 1) for r in transcript("ELSE", "E.1", "+", (1, 100), CDS=[(1, 100)])])
        tmp, done = self.run_script(rows, "--element", "CDS")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((tmp / "universe.txt").read_text().split(), ["OK"])   # PAST is not kept in part
        self.assertIn("4 genes, 1 with a sequence", done.stdout)
        self.assertRegex(done.stdout, r"1 gene\(s\) on sequences missing from the FASTA: 9")
        self.assertRegex(done.stdout, r"1 gene\(s\) beyond the end of their sequence")
        self.assertRegex(done.stdout, r"1 gene\(s\) with fewer than 30 known bases")

    def test_gene_with_parts_on_both_strands_is_left_out(self):
        # Trans-spliced (rps12, nad1): the annotation does not say in which order the parts are read.
        rows = transcript("OK", "OK.1", "+", (3001, 3100), CDS=[(3001, 3100)])
        rows += transcript("T", "T.1", "+", (1001, 1100), CDS=[(1001, 1100)])
        rows += [rows[-1].replace("1001\t1100\t.\t+", "2001\t2100\t.\t-")]
        rows += transcript("M", "M.1", "+", (5001, 5100), CDS=[(5001, 5100)])
        rows += transcript("M", "M.2", "-", (5051, 5200), CDS=[(5051, 5200)])
        for strategy, left_out in (("longest", "T"), ("merged", "M, T")):
            tmp, done = self.run_script(rows, "--element", "CDS", "--strategy", strategy)
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertNotIn("T", (tmp / "universe.txt").read_text().split())
            self.assertIn("3 genes,", done.stdout)
            self.assertIn(f"gene(s) with parts on both strands left out: {left_out}", done.stdout)
        # Default mRNA (body_only) collapses CDS to one span; it must still catch trans-spliced CDS.
        tmp, done = self.run_script(rows, "--element", "mRNA", "--strategy", "longest")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn("T", (tmp / "universe.txt").read_text().split())
        self.assertIn("gene(s) with parts on both strands left out: T", done.stdout)

    def test_unstranded_genes_are_left_out(self):
        rows = (transcript("OK", "OK.1", "+", (1001, 1300), exon=[(1001, 1300)], CDS=[(1101, 1300)])
                + transcript("DOT", "DOT.1", ".", (2001, 2300), exon=[(2001, 2300)], CDS=[(2101, 2300)]))
        for element in ("CDS", "mRNA"):
            with self.subTest(element):
                tmp, done = self.run_script(rows, "--element", element)
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual((tmp / "universe.txt").read_text().split(), ["OK"])
                self.assertIn("2 genes, 1 with a sequence", done.stdout)
                self.assertIn("1 gene(s) without a strand left out: DOT", done.stdout)
        # Derived UTRs do not guess 5'/3' for an unstranded transcript.
        tmp, done = self.run_script(rows, "--element", "five_prime_UTR")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((tmp / "universe.txt").read_text().split(), ["OK"])

    def test_transcripts_without_gene_rows_keep_the_dots_of_their_names(self):
        rows = []
        for name, start in (("Glyma.01G000100.1", 1001), ("Glyma.01G000100.2", 1001), ("Glyma.01G000200.1", 3001)):
            rows += [f"1\tx\tmRNA\t{start}\t{start + 99}\t.\t+\t.\tID={name}",
                     f"1\tx\tCDS\t{start}\t{start + 99}\t.\t+\t.\tParent={name}"]
        self.assertEqual(self.build(rows, "--element", "CDS"),
                         {"Glyma.01G000100": dna(1001, 1100), "Glyma.01G000200": dna(3001, 3100)})

    def test_unreadable_input_is_named_without_a_traceback(self):
        bad_row = [self.EXON[0], self.EXON[1].replace("1001", "start")]
        bad_genome = f">1\n{GENOME[:1200]}\xe9{GENOME[1200:]}\n"
        for rows, genome, where in ((bad_row, "", "a.gff3:3: start and end must be numbers"),
                                    (self.EXON, bad_genome, "g.fa:2: the sequence holds bytes that are not text")):
            _, done = self.run_script(rows, "--element", "exon", "--non-coding", genome=genome)
            self.assertNotEqual(done.returncode, 0)
            self.assertIn(where, done.stderr)
            self.assertNotIn("Traceback", done.stderr)

    def test_swapped_ends(self):
        rows = [self.EXON[0], self.EXON[1].replace("1001\t1400", "1400\t1001")]
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1400)})

    def test_repeated_row_counts_once(self):
        self.assertEqual(self.build(self.EXON + self.EXON[1:], "--element", "exon", "--non-coding"), {"A": dna(1001, 1400)})

    def test_text_that_is_not_utf8(self):
        rows = self.EXON + ["1\tx\tregion\t1\t9\t.\t+\t.\tNote=caf\xe9"]
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding"), {"A": dna(1001, 1400)})

    def test_first_of_two_fasta_records_with_one_name_is_used(self):
        genome = f">1\n{GENOME}\n>1\n{GENOME[::-1]}\n"
        self.assertEqual(self.build(self.EXON, "--element", "exon", "--non-coding", genome=genome), {"A": dna(1001, 1400)})
        short_first = f">1\n{GENOME[:1200]}\n>1\n{GENOME}\n"
        self.assertNotEqual(self.run_script(self.EXON, "--element", "exon", "--non-coding", genome=short_first)[1].returncode, 0)

    def test_minus_strand_complements_rna_u(self):
        rna_genome = f">1\n{'ACGU' * 25}\n"
        rows = transcript("A", "A.1", "-", (1, 40), exon=[(1, 40)])
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding", genome=rna_genome), {"A": "ACGT" * 10})

    def test_annotation_of_a_longer_assembly_is_an_error(self):
        _, done = self.run_script(["##sequence-region 1 1 99999"] + self.EXON, "--element", "exon", "--non-coding")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("same assembly", done.stderr)

    def test_assembly_gaps_are_not_sequence(self):
        rows = self.EXON + transcript("B", "B.1", "+", (3001, 3100), exon=[(3001, 3100)])
        genome = f">1\n{GENOME[:1000]}{'N' * 400}{GENOME[1400:]}\n"
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding", genome=genome), {"B": dna(3001, 3100)})

    def test_ambiguous_letters_other_than_n_are_not_sequence_either(self):
        rows = self.EXON + transcript("B", "B.1", "+", (3001, 3100), exon=[(3001, 3100)])
        genome = f">1\n{GENOME[:1000]}{'R' * 380}{GENOME[1380:]}\n"
        self.assertEqual(self.build(rows, "--element", "exon", "--non-coding", genome=genome), {"B": dna(3001, 3100)})

    def test_gene_names_in_other_annotation_styles(self):
        def rows(gene, rna, attrs):
            return [f"1\tx\tgene\t1001\t1400\t.\t+\t.\tID={gene};{attrs}",
                    f"1\tx\tmRNA\t1001\t1400\t.\t+\t.\tID={rna};Parent={gene}",
                    f"1\tx\texon\t1001\t1400\t.\t+\t.\tID=e1;Parent={rna}"]
        for style, options in ((rows("gene-A", "rna-A.1", "gbkey=Gene"), ()),
                               (rows("A.v1", "A.1.v1", "Name=A"), ("--id-key", "Name=")),
                               (rows("gene:x", "transcript:x.1", "gene_id=A"), ())):
            style = style + [style[1].replace("mRNA", "CDS").replace("ID=", "Parent=").split(";")[0]]
            for element in ("exon", "mRNA"):
                extra = ("--keep-utr",) if element == "mRNA" else ()
                self.assertEqual(self.build(style, "--element", element, *extra, *options), {"A": dna(1001, 1400)})


@unittest.skipUnless((REPO / "build" / "pmet_index").exists(), "needs 'make build'")
class WorkflowTests(unittest.TestCase):
    def test_gz_input_and_at_most_a_fifth_of_the_genes_per_motif(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp)
        rng = random.Random(1)
        (tmp / "g.fa").write_text(">1\n" + "".join(rng.choices("ACGT", k=60000)) + "\n")
        rows = [r for i in range(2000, 60000, 2000) for r in
                transcript(f"g{i}", f"g{i}.1", "+", (i, i + 500), exon=[(i, i + 500)], CDS=[(i, i + 500)])]     # 29 genes
        (tmp / "a.gff3").write_text("\n".join(rows) + "\n")
        (tmp / "list.txt").write_text("".join(f"c\tg{i}\n" for i in range(2000, 20000, 2000)))
        for name in ("g.fa", "a.gff3"):
            (tmp / f"{name}.gz").write_bytes(gzip.compress((tmp / name).read_bytes()))
        tables = []
        for suffix in ("", ".gz"):
            out = tmp / f"out{suffix}"
            done = subprocess.run(["bash", "scripts/workflows/elements.sh", "-e", "exon", "-o", str(out),
                                   "-s", f"{tmp}/g.fa{suffix}", "-a", f"{tmp}/a.gff3{suffix}",
                                   "-m", "data/examples/intervals/motif.meme", "-g", str(tmp / "list.txt")],
                                  cwd=REPO, capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
            self.assertIn("-n 5000 lowered to 5", done.stderr)
            pairs = out / "pairing" / "list"
            self.assertEqual(json.loads((pairs / "run.json").read_text())["parameters"]["sequence_num"], "5")
            tables.append((pairs / "motif_output.txt").read_text())
        self.assertEqual(tables[0], tables[1])


if __name__ == "__main__":
    unittest.main()
