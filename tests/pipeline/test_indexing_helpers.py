#!/usr/bin/env python3
"""Reading interval sequences and their base frequencies."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "indexing"))

import build_elements  # noqa: E402
import build_promoters  # noqa: E402
from background import frequencies  # noqa: E402
from interval_lengths import records  # noqa: E402


def write(text: str) -> Path:
    handle = tempfile.NamedTemporaryFile("w", delete=False, newline="", encoding="utf-8")
    handle.write(text)
    handle.close()
    return Path(handle.name)


class RecordTests(unittest.TestCase):
    def test_first_record_wins_and_whitespace_is_ignored(self):
        source = write(">a desc\nACGT\nAC\n>b\r\nAC GT\r\n>a\nTTTTTTTTTT\n>c\n")
        self.assertEqual(list(records(source)), [("a", "ACGTAC"), ("b", "ACGT"), ("c", "")])

    def test_a_byte_order_mark_does_not_hide_the_first_record(self):
        source = write("\ufeff>a\nACGT\n>b\nAC\n")
        self.assertEqual(list(records(source)), [("a", "ACGT"), ("b", "AC")])
        for module in (build_promoters, build_elements):
            self.assertEqual([(n, bytes(s)) for n, s in module.read_fasta(source)],
                             [("a", b"ACGT"), ("b", b"AC")], module.__name__)

    def test_a_sequence_with_a_character_outside_ascii_is_named(self):
        # The scan counts bytes, so the listed length would fall short of it.
        source = write(">ok\n" + "ACGT" * 6 + "\n>bad\n" + "ACGT" * 5 + "\u00e9ACGT\n")
        out = Path(tempfile.mkdtemp())
        done = subprocess.run([sys.executable, str(REPO / "scripts/indexing/interval_lengths.py"), str(source),
                               str(out / "usable.fa"), str(out / "lengths.tsv")], capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        self.assertIn("'bad'", done.stderr)
        self.assertIn("ASCII", done.stderr)

    def test_chromosome_names_are_read_behind_a_byte_order_mark(self):
        fasta = write("\ufeff>Chr1\nACGT\n>Chr2\nACGT\n")
        gff = write("1\t.\tgene\t1\t4\t.\t+\t.\tID=a\n2\t.\tgene\t1\t4\t.\t+\t.\tID=b\n")
        copy = Path(tempfile.mkdtemp()) / "copy.gff3"
        done = subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                               f"match_chromosomes {fasta} {gff} {copy}"],
                              cwd=REPO, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual([line.split("\t")[0] for line in copy.read_text().splitlines()], ["Chr1", "Chr2"])


    def test_a_record_without_a_name_is_an_error(self):
        with self.assertRaisesRegex(SystemExit, ":3: record without a name"):
            list(records(write(">a\nACGT\n>\nACGT\n")))

    def test_only_bases_the_scan_reads_count_as_known(self):
        source, out = write(f">digits\n{'1234' * 10}\n>iupac\n{'RYKM' * 10}\n>rna\n{'acgu' * 5}\n"), Path(tempfile.mkdtemp())
        done = subprocess.run([sys.executable, str(REPO / "scripts/indexing/interval_lengths.py"), str(source),
                               str(out / "u.fa"), str(out / "l.tsv")], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((out / "l.tsv").read_text(), "rna\t20\n")


class BackgroundTests(unittest.TestCase):
    def test_both_strands_as_fasta_get_markov_counts_them(self):
        source = write(">a ACGT\nAAAAAcgNN\n>b\nTTC\n")
        self.assertEqual([f"{v:.3e}" for v in frequencies(source).values()],
                         ["3.495e-01", "1.505e-01", "1.505e-01", "3.495e-01"])

    def test_the_printed_frequencies_keep_seven_digits(self):
        # Four digits moved a p-value by up to 0.2 percent for a 20-column motif.
        source = write(">a\n" + "A" * 3419 + "C" * 1581 + "G" * 1582 + "T" * 3421 + "\n")
        done = subprocess.run([sys.executable, str(REPO / "scripts/indexing/background.py"), str(source)],
                              capture_output=True, text=True, check=True)
        printed = dict(line.split() for line in done.stdout.splitlines() if not line.startswith("#"))
        for base, value in frequencies(source).items():
            self.assertEqual(printed[base], f"{value:.6e}")
            self.assertLess(abs(float(printed[base]) / value - 1), 1e-6)


class ContractTests(unittest.TestCase):
    def check(self, motif: str, stem: str, segments: str = "") -> subprocess.CompletedProcess:
        root = Path(tempfile.mkdtemp())
        (root / "fimohits").mkdir()
        (root / "fimohits" / f"{stem}.bin").write_bytes(b"PMETBN01")
        (root / "binomial_thresholds.txt").write_text(f"{motif}\t1e-3\n")
        (root / "IC.txt").write_text(f"{motif} 2.0 2.0\n")
        (root / "universe.txt").write_text("g\n")
        (root / "promoter_lengths.txt").write_text("g\t30\n")
        if segments:
            (root / "segments.txt").write_text(segments)
        return subprocess.run([sys.executable, str(REPO / "scripts/indexing/check_homotypic_contract.py"), str(root)],
                              capture_output=True, text=True)

    def test_a_hit_file_is_named_without_the_leading_plus_of_its_motif(self):
        done = self.check("+ABC", "ABC")
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_the_table_of_sequences_with_ambiguous_bases_is_checked(self):
        self.assertEqual(self.check("ABC", "ABC", "g\t30\t10,19\n").returncode, 0)
        for bad in ("h\t30\t10,19\n", "g\t30\t10,20\n", "g\t30\n", "g\t30\t10,x\n", "g\t30\t9\ng\t30\t9\n"):
            self.assertEqual(self.check("ABC", "ABC", bad).returncode, 1, bad)

    def test_a_hit_file_of_another_motif_fails(self):
        self.assertEqual(self.check("ABC", "ABD").returncode, 1)


if __name__ == "__main__":
    unittest.main()
