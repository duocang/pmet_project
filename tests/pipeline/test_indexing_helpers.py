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


if __name__ == "__main__":
    unittest.main()
