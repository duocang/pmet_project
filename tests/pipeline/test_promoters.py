#!/usr/bin/env python3
"""Promoter extraction: every way neighbouring genes can be arranged."""

from __future__ import annotations

import contextlib
import gzip
import io
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

from build_promoters import Gene, extract, promoters, read_genes  # noqa: E402

SIZE = 5000


def gene(name, start, end, strand="+", utr_end=None):
    return Gene(name, start, end, strand, utr_end)


def cut(*genes, length=1000, gap=0, overlap=False, utr=False, size=SIZE):
    """name -> (start, end) of every promoter."""
    return {g.name: (s, e) for g, s, e in promoters(list(genes), size, length, gap, overlap, utr)}


class NeighbourTests(unittest.TestCase):
    """Target X is the + gene [2000, 3000) or the - gene [2000, 3000)."""

    def check(self, others, plus, minus):
        for strand, expected in (("+", plus), ("-", minus)):
            with self.subTest(strand):
                self.assertEqual(cut(gene("X", 2000, 3000, strand), *others).get("X"), expected)

    def test_no_neighbour(self):
        self.check([], (1000, 2000), (3000, 4000))

    def test_neighbour_inside_the_window_stops_it(self):
        for strand in "+-":   # tandem, head-to-head, tail-to-head: only position matters
            self.check([gene("L", 1200, 1500, strand), gene("R", 3400, 3600, strand)], (1500, 2000), (3000, 3400))

    def test_nearest_of_several_neighbours_wins(self):
        self.check([gene("L1", 1100, 1200), gene("L2", 1600, 1700, "-"),
                    gene("R1", 3300, 3350), gene("R2", 3800, 3900)], (1700, 2000), (3000, 3300))

    def test_long_neighbour_hidden_behind_a_short_one(self):
        self.check([gene("L1", 100, 1900), gene("L2", 1200, 1300),
                    gene("R1", 3100, 4900), gene("R2", 3700, 3800)], (1900, 2000), (3000, 3100))

    def test_neighbour_covering_the_tss_leaves_no_promoter(self):
        self.check([gene("L", 1700, 2100), gene("R", 2900, 3300)], None, None)

    def test_touching_neighbour_leaves_no_promoter(self):
        self.check([gene("L", 1700, 2000), gene("R", 3000, 3300)], None, None)

    def test_fewer_than_20_free_bases_do_not_jump_over_the_neighbour(self):
        self.check([gene("L", 1700, 1981), gene("R", 3019, 3300)], None, None)
        self.check([gene("L", 1700, 1980), gene("R", 3020, 3300)], (1980, 2000), (3000, 3020))

    def test_nested_in_another_gene(self):
        self.check([gene("host", 500, 4500, "-")], None, None)

    def test_gene_nested_in_the_target_is_ignored(self):
        self.check([gene("inner", 2400, 2500)], (1000, 2000), (3000, 4000))

    def test_same_interval_on_both_strands(self):
        found = cut(gene("a", 2000, 3000), gene("b", 2000, 3000, "-"))
        self.assertEqual(found, {"a": (1000, 2000), "b": (3000, 4000)})

    def test_head_to_head_genes_share_the_space_between_them(self):
        found = cut(gene("a", 1000, 1500, "-"), gene("b", 1800, 2500))
        self.assertEqual(found, {"a": (1500, 1800), "b": (1500, 1800)})

    def test_overlap_allowed_ignores_neighbours(self):
        others = [gene("L", 1700, 2100), gene("R", 2900, 3300)]
        self.assertEqual(cut(gene("X", 2000, 3000), *others, overlap=True)["X"], (1000, 2000))

    def test_unnamed_or_strandless_genes_block_but_get_no_promoter(self):
        found = cut(gene("X", 2000, 3000), gene(None, 1500, 1600), gene("s", 1000, 1100, "?"))
        self.assertEqual(found, {"X": (1600, 2000)})


class EdgeTests(unittest.TestCase):
    def test_chromosome_ends(self):
        self.assertEqual(cut(gene("a", 300, 900)), {"a": (0, 300)})
        self.assertEqual(cut(gene("a", 4000, 4700, "-")), {"a": (4700, 5000)})
        self.assertEqual(cut(gene("a", 0, 900), gene("b", 4000, 5000, "-")), {})

    def test_gene_beyond_the_sequence(self):
        self.assertEqual(cut(gene("a", 4000, 5100, "-"), gene("b", 5200, 5300)), {})
        self.assertEqual(cut(gene("a", 5000, 5100, "+")), {})      # starts right after the last base

    def test_gap_is_taken_out_of_the_window(self):
        self.assertEqual(cut(gene("a", 2000, 2500), gap=100), {"a": (1000, 1900)})
        self.assertEqual(cut(gene("a", 2000, 2500, "-"), gap=100), {"a": (2600, 3500)})

    def test_gene_inside_the_gap_still_blocks(self):
        self.assertNotIn("a", cut(gene("a", 2000, 2500), gene("n", 1930, 1960), gap=100))


class UtrTests(unittest.TestCase):
    def test_extends_to_the_end_of_the_utr(self):
        self.assertEqual(cut(gene("a", 2000, 3000, "+", 2200), utr=True), {"a": (1000, 2200)})
        self.assertEqual(cut(gene("a", 2000, 3000, "-", 2900), utr=True), {"a": (2900, 4000)})
        self.assertEqual(cut(gene("a", 2000, 3000), utr=True), {"a": (1000, 2000)})

    def test_stays_on_the_sequence_and_never_shrinks_the_promoter(self):
        self.assertEqual(cut(gene("a", 4900, 5500, "+", 5200), utr=True), {"a": (3900, 5000)})
        self.assertEqual(cut(gene("a", 2000, 3000, "+", 1990), utr=True), {"a": (1000, 2000)})
        self.assertEqual(cut(gene("a", 2000, 3000, "-", 3010), utr=True), {"a": (3000, 4000)})

    def test_stops_at_a_gene_inside_the_utr(self):
        a, n = gene("a", 2000, 3000, "+", 2500), gene("n", 2300, 2350, "-")
        self.assertEqual(cut(a, n, utr=True)["a"], (1000, 2300))
        self.assertEqual(cut(a, n, utr=True, overlap=True)["a"], (1000, 2500))
        a, n = gene("a", 2000, 3000, "-", 2500), gene("n", 2600, 2700)
        self.assertEqual(cut(a, n, utr=True)["a"], (2700, 4000))


class BruteForceTests(unittest.TestCase):
    """Walk outwards from every TSS one base at a time and compare."""

    @staticmethod
    def walk(target, genes, length, gap, overlap, utr):
        def taken(base):
            return not overlap and any(g is not target and g.start <= base < g.end for g in genes)
        step = -1 if target.strand == "+" else 1
        first = target.start if target.strand == "+" else target.end - 1
        upstream, base = [], first + step
        while len(upstream) < length and 0 <= base < SIZE and not taken(base):
            upstream.append(base)
            base += step
        upstream = upstream[gap:]
        if len(upstream) < 20:
            return None
        bases, base = upstream, first
        utr_bases = set()
        if utr and target.utr_end is not None:
            utr_bases = set(range(*sorted((target.utr_end, target.start if step < 0 else target.end))))
        while base in utr_bases and not taken(base):
            bases.append(base)
            base -= step
        return min(bases), max(bases) + 1

    def test_random_layouts(self):
        rng = random.Random(1)
        for _ in range(1500):
            genes = []
            for i in range(rng.randint(1, 9)):
                start = rng.randrange(0, SIZE - 60)
                end = min(SIZE, start + rng.choice([30, 200, 900, 2500]))
                genes.append(gene(str(i), start, end, rng.choice("+-"), rng.choice([None, rng.randint(start, end)])))
            overlap, utr = rng.random() < 0.3, rng.random() < 0.5
            gap = 0 if utr else rng.choice([0, 50])
            found = cut(*genes, length=700, gap=gap, overlap=overlap, utr=utr)
            for g in genes:
                self.assertEqual(found.get(g.name), self.walk(g, genes, 700, gap, overlap, utr), (g, genes))


def write(text):
    path = Path(tempfile.mkdtemp()) / "f"
    path.write_text(text)
    return path


def gff(*rows):
    return write("##gff-version 3\n" + "".join(
        f"{c}\tx\t{kind}\t{s}\t{e}\t.\t{strand}\t.\t{attrs}\n" for c, kind, s, e, strand, attrs in rows))


class AnnotationTests(unittest.TestCase):
    def test_cds_reaches_its_gene_whatever_the_names_look_like(self):
        path = gff(("1", "gene", 101, 900, "+", "ID=gene-LOC1;locus_tag=AT1"),
                   ("1", "mRNA", 101, 900, "+", "ID=rna-1;Parent=gene-LOC1"),
                   ("1", "gene", 201, 300, "+", "ID=gene-LOC2;locus_tag=AT2"),
                   ("1", "CDS", 251, 300, "+", "ID=cds-2;Parent=gene-LOC2"),
                   ("1", "CDS", 401, 500, "+", "ID=cds-1;Parent=rna-1"),
                   ("1", "CDS", 601, 700, "+", "ID=cds-1;Parent=rna-1"))
        self.assertEqual(read_genes(path, "locus_tag=")["1"],
                         [Gene("AT1", 100, 900, "+", 400), Gene("AT2", 200, 300, "+", 250)])

    def test_id_is_the_fallback_without_its_prefix(self):
        path = gff(("1", "gene", 1, 10, "+", "ID=gene:AT1"), ("1", "gene", 21, 30, "+", "ID=gene-AT2"))
        self.assertEqual([g.name for g in read_genes(path, "gene_id=")["1"]], ["AT1", "AT2"])

    def test_rows_outside_the_universe_still_block(self):
        path = gff(("1", "gene", 1, 10, "+", "gene_id=a"), ("1", "ncRNA_gene", 21, 30, "+", "gene_id=b"),
                   ("1", "gene", 41, 50, "+", "gene_id=a"), ("1", "gene", 61, 70, "+", "note=x"))
        self.assertEqual([g.name for g in read_genes(path, "gene_id=", strict=True)["1"]], ["a", None, None, None])

    def test_a_gene_row_inside_its_own_gene_is_not_another_gene(self):
        path = gff(("1", "gene", 1, 100, "+", "ID=a"), ("1", "pseudogene", 11, 90, "+", "ID=a1;Parent=a"))
        self.assertEqual([g.name for g in read_genes(path, "ID=")["1"]], ["a"])

    def test_unusable_names_fall_back_to_the_id(self):
        path = gff(("1", "gene", 1, 10, "+", "ID=t1;Name=tRNA-His (GUG)"), ("1", "gene", 21, 30, "+", "ID=t2;Name="))
        self.assertEqual([g.name for g in read_genes(path, "Name=")["1"]], ["t1", "t2"])

    def test_gene_without_any_usable_name_only_blocks(self):
        path = gff(("1", "gene", 1, 10, "+", "gene_id="), ("1", "gene", 21, 30, "+", "gene_id=a b"))
        self.assertEqual([g.name for g in read_genes(path, "gene_id=")["1"]], [None, None])

    def test_key_without_equals_sign(self):
        path = gff(("1", "gene", 1, 10, "+", "gene_id=A"))
        self.assertEqual(read_genes(path, "gene_id")["1"][0].name, "A")

    def test_overlapping_rows_of_one_gene_are_merged(self):
        path = gff(("1", "gene", 2001, 2500, "+", "ID=g"), ("1", "gene", 1951, 2400, "+", "ID=g"))
        self.assertEqual(read_genes(path, "ID=")["1"], [Gene("g", 1950, 2500, "+", None)])

    def test_overlapping_rows_of_one_name_on_two_strands_are_one_gene(self):
        path = gff(("1", "gene", 2001, 2500, "+", "ID=x1;gene_id=A"), ("1", "gene", 1901, 2100, "-", "ID=x2;gene_id=A"))
        self.assertEqual(read_genes(path, "gene_id=")["1"], [Gene("A", 1900, 2500, "+", None)])

    def test_one_gene_listed_by_two_sources(self):
        path = gff(("1", "gene", 2001, 2500, "+", "ID=x1;gene_id=A"), ("1", "gene", 1951, 2400, "+", "ID=x2;gene_id=A"),
                   ("1", "exon", 1951, 2000, "+", "Parent=x2"), ("1", "CDS", 2101, 2200, "+", "Parent=x1"))
        self.assertEqual(read_genes(path, "gene_id=")["1"], [Gene("A", 1950, 2500, "+", 2000)])

    def test_cds_reaching_past_its_gene_row(self):
        path = gff(("1", "gene", 2001, 2500, "-", "ID=g"), ("1", "CDS", 2101, 2503, "-", "Parent=g"))
        self.assertEqual(read_genes(path, "ID=")["1"][0].utr_end, 2503)

    def test_start_and_end_swapped(self):
        path = gff(("1", "gene", 3000, 2001, "-", "ID=g"))
        self.assertEqual(read_genes(path, "ID=")["1"], [Gene("g", 2000, 3000, "-", None)])

    def test_text_that_is_not_utf8(self):
        path = gff(("1", "gene", 1, 10, "+", "ID=g;Note=prot"))
        path.write_bytes(path.read_bytes().replace(b"prot", b"prot\xe9ine"))
        self.assertEqual(read_genes(path, "ID=")["1"][0].name, "g")


class UtrEndTests(unittest.TestCase):
    """Where the 5' UTR next to the TSS ends, for the gene 1001-2000 on either strand."""

    def check(self, expected, *parts):
        """parts: (type, transcript, first, last), counted from the TSS."""
        for strand in "+-":
            def place(first, last):
                return (1000 + first, 1000 + last) if strand == "+" else (2001 - last, 2001 - first)
            rows = [("1", "gene", 1001, 2000, strand, "ID=g")]
            rows += [("1", "mRNA", 1001, 2000, strand, f"ID={t};Parent=g") for t in sorted({p[1] for p in parts})]
            rows += [("1", kind, *place(a, b), strand, f"Parent={t}") for kind, t, a, b in parts]
            end = None if expected is None else 1000 + expected if strand == "+" else 2000 - expected
            with self.subTest(strand):
                self.assertEqual(read_genes(gff(*rows), "ID=")["1"][0].utr_end, end)

    def test_first_coding_base_in_the_first_exon(self):
        self.check(100, ("exon", "t", 1, 300), ("CDS", "t", 101, 300))

    def test_first_intron(self):
        self.check(80, ("exon", "t", 1, 80), ("exon", "t", 201, 500), ("CDS", "t", 301, 500))

    def test_longest_first_exon_of_the_isoforms_sharing_the_tss(self):
        self.check(120, ("exon", "t", 1, 80), ("exon", "u", 1, 120), ("exon", "v", 51, 400), ("CDS", "t", 301, 400))

    def test_gene_row_longer_than_its_transcripts(self):
        self.check(80, ("exon", "t", 31, 80), ("exon", "t", 201, 500), ("CDS", "t", 301, 500))

    def test_first_coding_base_of_any_isoform(self):
        self.check(60, ("exon", "t", 1, 200), ("CDS", "t", 101, 200), ("exon", "u", 41, 200), ("CDS", "u", 61, 200))

    def test_annotation_without_exon_rows(self):
        self.check(80, ("five_prime_UTR", "t", 1, 80), ("five_prime_UTR", "t", 201, 300), ("CDS", "t", 301, 500))
        self.check(300, ("CDS", "t", 301, 500))

    def test_gene_without_cds(self):
        self.check(None, ("exon", "t", 1, 300))


class SequenceTests(unittest.TestCase):
    def test_strand_lengths_and_missing_chromosomes(self):
        out = Path(tempfile.mkdtemp())
        genome = write(">1 first\r\n" + "A" * 10 + "CCGGT" * 2 + "\r\n" + "CCGGT" * 2 + "a" * 20 + "\r\n>2\nACGTN\n")
        path = gff(("1", "gene", 31, 40, "+", "gene_id=p"), ("1", "gene", 1, 10, "-", "gene_id=m"),
                   ("3", "gene", 1, 10, "+", "gene_id=lost"))
        extract(genome, path, out, length=20)
        self.assertEqual((out / "promoters.fa").read_text().split(), [">m", "ACCGG" * 4, ">p", "CCGGT" * 4])
        self.assertEqual((out / "promoter_lengths.txt").read_text(), "m\t20\np\t20\n")
        self.assertEqual((out / "universe.txt").read_text(), "m\np\n")
        self.assertEqual((out / "promoters.bed").read_text(), "1\t10\t30\tm\t1\t-\n1\t10\t30\tp\t1\t+\n")


    def test_assembly_gaps_are_not_a_promoter(self):
        out = Path(tempfile.mkdtemp())
        genome = write(">1\n" + "N" * 81 + "A" * 19 + "C" * 100 + "n" * 80 + "A" * 20 + "C" * 100 + "\n")
        path = gff(("1", "gene", 101, 200, "+", "gene_id=gap"), ("1", "gene", 301, 400, "+", "gene_id=ok"))
        extract(genome, path, out, length=100)
        self.assertEqual((out / "universe.txt").read_text(), "ok\n")

    def test_genes_without_a_strand_are_reported_as_such(self):
        genome = write(">1\n" + "ACGT" * 100 + "\n")
        path = gff(("1", "gene", 101, 150, "+", "gene_id=ok"), ("1", "gene", 301, 350, ".", "gene_id=flat"))
        report = io.StringIO()
        with contextlib.redirect_stdout(report):
            extract(genome, path, Path(tempfile.mkdtemp()), length=50)
        self.assertIn("1 gene(s) without a strand", report.getvalue())
        self.assertNotIn("free, known bases upstream", report.getvalue())

    def test_genome_that_is_not_text_is_named(self):
        genome = write(">1\n" + "ACGT" * 50 + "\xe9" + "ACGT" * 50 + "\n")
        with self.assertRaisesRegex(SystemExit, ":2: the sequence holds bytes that are not text"):
            extract(genome, gff(("1", "gene", 101, 150, "+", "gene_id=g")), Path(tempfile.mkdtemp()), length=50)

    def test_ambiguous_letters_other_than_n_are_not_a_promoter_either(self):
        out = Path(tempfile.mkdtemp())
        genome = write(">1\n" + "R" * 81 + "A" * 19 + "C" * 100 + "y" * 80 + "A" * 20 + "C" * 100 + "\n")
        path = gff(("1", "gene", 101, 200, "+", "gene_id=gap"), ("1", "gene", 301, 400, "+", "gene_id=ok"))
        extract(genome, path, out, length=100)
        self.assertEqual((out / "universe.txt").read_text(), "ok\n")

    def test_genes_beyond_the_end_are_reported_as_such(self):
        # A GTF declares no sequence lengths: this is the only sign of another assembly.
        genome = write(">1\n" + "ACGT" * 100 + "\n")
        path = gff(("1", "gene", 101, 150, "+", "gene_id=ok"), ("1", "gene", 401, 450, "+", "gene_id=past"))
        report, out = io.StringIO(), Path(tempfile.mkdtemp())
        with contextlib.redirect_stdout(report):
            extract(genome, path, out, length=50)
        self.assertEqual((out / "universe.txt").read_text(), "ok\n")
        self.assertIn("1 gene(s) with a TSS beyond the end of their sequence", report.getvalue())
        self.assertNotIn("free, known bases upstream", report.getvalue())

    def test_annotation_of_another_assembly(self):
        genome, rows = write(">1\n" + "ACGT" * 50 + "\n"), "1\tx\tgene\t101\t150\t.\t+\t.\tgene_id=g\n"
        extract(genome, write("##sequence-region   1 1 200\n" + rows), Path(tempfile.mkdtemp()), length=50)
        with self.assertRaisesRegex(SystemExit, "same assembly"):
            extract(genome, write("##sequence-region   1 1 201\n" + rows), Path(tempfile.mkdtemp()), length=50)


@unittest.skipUnless((REPO / "build" / "pmet_index").exists(), "needs 'make build'")
class WorkflowTests(unittest.TestCase):
    MOTIFS = "data/examples/intervals/motif.meme"

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.tmp)
        rng = random.Random(1)
        names = [f"g{i}" for i in range(2000, 60000, 2000)]     # 29 promoters
        (cls.tmp / "g.fa").write_text(">chr1\n" + "".join(rng.choices("ACGT", k=60000)) + "\n")
        (cls.tmp / "a.gff3").write_text("".join(
            f"chr1\tx\tgene\t{n[1:]}\t{int(n[1:]) + 500}\t.\t+\t.\tID={n};gene_id={n}\n" for n in names))
        (cls.tmp / "genes.txt").write_text("".join(f"c\t{n}\n" for n in names[:9]))

    def run_script(self, script, *args, **env):
        done = subprocess.run(["bash", f"scripts/workflows/{script}", *map(str, args)], cwd=REPO,
                              env={**os.environ, **env}, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout + done.stderr

    def test_gz_genome_and_annotation_give_the_same_index(self):
        for name in ("g.fa", "a.gff3"):
            (self.tmp / f"{name}.gz").write_bytes(gzip.compress((self.tmp / name).read_bytes()))
        indexes = []
        for suffix in ("", ".gz"):
            out = self.tmp / f"index{suffix}"
            self.run_script("promoter.sh", "-I", "-o", out, "-m", self.MOTIFS,
                            "-s", f"{self.tmp}/g.fa{suffix}", "-a", f"{self.tmp}/a.gff3{suffix}")
            indexes.append([(out / "indexing" / f).read_text() for f in ("universe.txt", "promoter_lengths.txt", "binomial_thresholds.txt")])
        self.assertEqual(len(indexes[0][0].splitlines()), 29)
        self.assertEqual(indexes[0], indexes[1])

    def test_a_motif_keeps_at_most_a_fifth_of_the_promoters(self):
        inputs = ("-s", self.tmp / "g.fa", "-a", self.tmp / "a.gff3", "-m", self.MOTIFS)
        out = self.run_script("promoter.sh", *inputs, "-g", self.tmp / "genes.txt",
                              "-o", self.tmp / "run")
        self.assertIn("-n 5000 lowered to 5", out)
        self.assertEqual(json.loads((self.tmp / "run" / "pairing" / "run.json").read_text())["parameters"]["promoter_num"], "5")
        # A sweep names its folders after -n, so it has to say so too.
        out = self.run_script("sweep.sh", "-o", self.tmp / "sweep", "-t", "2", "--", *inputs,
                              LENGTHS="500", MAXKS="5", TOPNS="5000", GENES=str(self.tmp / "genes.txt"))
        self.assertIn("-n 5000 lowered to 5", out)


if __name__ == "__main__":
    unittest.main()
