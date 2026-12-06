#!/usr/bin/env python3
"""The workflow scripts' contract: backend flags, gene filtering, run.json."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "apps"))
sys.path.insert(0, str(REPO / "scripts" / "workflows"))

from pmet_backend.services.executor import PMETExecutor  # noqa: E402
from run_record import record  # noqa: E402

META = {"task_id": "pmet_x", "email": "a@example.com", "genes_file": "g", "fasta_file": "f",
        "gff3_file": "a", "meme_file": "m", "premade_index": "i", "result_link": "l"}


class BackendCommandTests(unittest.TestCase):
    def test_every_flag_the_backend_passes_is_accepted(self):
        executor = PMETExecutor()
        for mode, script_name in executor.SCRIPT_MAP.items():
            with self.subTest(mode):
                script = REPO / script_name
                spec = re.search(r"getopts '([^']+)'", script.read_text()).group(1)
                builder = getattr(executor, f"_build_{mode}_cmd")
                command = builder({**META, "mode": mode}, script)[1:]
                # strictly flag/value pairs: no positional arguments
                self.assertEqual(len(command) % 2, 0, command)
                for flag in command[::2]:
                    self.assertRegex(flag, r"^-[A-Za-z]$")
                    self.assertIn(flag[1] + ":", spec, f"{script_name} rejects {flag}")

    def test_help_works_and_unknown_options_fail(self):
        for script in sorted((REPO / "scripts" / "workflows").glob("*.sh")):
            if script.name == "common.sh":
                continue
            with self.subTest(script.name):
                ok = subprocess.run(["bash", str(script), "-h"], capture_output=True, text=True)
                self.assertEqual(ok.returncode, 0, ok.stderr)
                self.assertIn("Usage:", ok.stdout)
                bad = subprocess.run(["bash", str(script), "-Z"], capture_output=True)
                self.assertNotEqual(bad.returncode, 0)


class EntryPointTests(unittest.TestCase):
    @unittest.skipUnless((REPO / "build" / "pmet_pair").exists(), "needs 'make build'")
    def test_paths_are_relative_to_the_callers_folder(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "my genes.txt").write_text("c\tAT1G05680\nc\tAT2G20120\n")
        subprocess.run([REPO / "pmet", "pair", "-d", "data/examples/index",
                        "-g", "my genes.txt", "-o", "out"], cwd=tmp, check=True, capture_output=True)
        self.assertTrue((tmp / "out" / "motif_output.txt").exists())


class CommandReferenceTests(unittest.TestCase):
    def test_every_option_is_listed_in_both_languages(self):
        for part in (REPO / "docs" / "commands.md").read_text().split('<a id="cn">'):
            sections = dict(re.findall(r"^### `\./pmet (\w+)`\n(.*?)(?=^##)", part, re.M | re.S))
            for script in sorted((REPO / "scripts" / "workflows").glob("*.sh")):
                if script.name == "common.sh":
                    continue
                with self.subTest(script.name, language=part[:20]):
                    letters = re.search(r"getopts ':([^']+)'", script.read_text()).group(1).replace(":", "")
                    help_text = re.findall(r"^  -(\w), --([\w-]+)", script.read_text(), re.M)
                    self.assertEqual(sorted(short for short, _ in help_text), sorted(letters))
                    listed = re.findall(r"^\| `-(\w)`, `--([\w-]+)` \|", sections[script.stem], re.M)
                    self.assertEqual(sorted(listed), sorted(help_text))


class LongOptionTests(unittest.TestCase):
    def expand(self, script, *args):
        source = (REPO / "scripts" / "workflows" / f"{script}.sh").read_text()
        usage = re.search(r"^usage\(\) \{.*?^\}", source, re.M | re.S).group(0)
        done = subprocess.run(["bash", "-c", f"""set -euo pipefail
            source scripts/workflows/common.sh; {usage}
            short_options "$@"; printf '%s\\n' "${{args[@]}}" """, "-", *args], cwd=REPO, capture_output=True, text=True)
        return done.stdout.splitlines() if done.returncode == 0 else done.stderr

    def test_long_options_become_short_ones(self):
        self.assertEqual(self.expand("promoter", "--genes", "my genes.txt", "-k", "3", "--length=500", "--index-only"),
                         ["-g", "my genes.txt", "-k", "3", "-p", "500", "-I"])
        self.assertEqual(self.expand("sweep", "--threads", "2", "--", "--genome", "g.fa"),
                         ["-t", "2", "--", "--genome", "g.fa"])
        self.assertIn("unknown option --genom", self.expand("promoter", "--genom", "x"))


class DefaultsTests(unittest.TestCase):
    def test_web_and_command_line_share_the_ic_threshold(self):
        from pmet_backend.api.models.task import TaskCreate
        web = TaskCreate.model_fields["ic_threshold"].default
        for script in sorted((REPO / "scripts" / "workflows").glob("*.sh")):
            for found in re.findall(r"(?<![\w-])ic=(\d+)", script.read_text()):
                self.assertEqual(int(found), web, script.name)
        store = (REPO / "apps/pmet_frontend/lib/store.ts").read_text()
        self.assertIn(f"ic_threshold: {web},", store)

    def test_web_and_command_line_share_the_ic_range(self):
        from pmet_backend.api.models.task import TaskCreate
        low, high = (next(getattr(m, name) for m in TaskCreate.model_fields["ic_threshold"].metadata
                          if hasattr(m, name)) for name in ("ge", "le"))
        for value, accepted in ((low - 1, False), (low, True), (high, True), (high + 1, False), ("2.5", False)):
            done = subprocess.run(["bash", "-c", 'source scripts/workflows/common.sh; check_numbers "$@"',
                                   "_", "5", "5000", "0.05", str(value), "4"], cwd=REPO, capture_output=True)
            self.assertEqual(done.returncode == 0, accepted, value)

    def test_web_and_command_line_share_the_utr_choice(self):
        from pmet_backend.api.models.task import TaskCreate
        default = re.search(r"\butr=(Yes|No)\b", (REPO / "scripts/workflows/promoter.sh").read_text()).group(1)
        self.assertEqual(TaskCreate.model_fields["utr5"].default, default)
        self.assertIn(f"utr5: '{default}',", (REPO / "apps/pmet_frontend/lib/store.ts").read_text())


class GeneFilterTests(unittest.TestCase):
    def filter(self, genes, universe="AT1\t100\nAT2\n"):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "universe").write_text(universe)
        (tmp / "genes").write_text(genes)
        subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                        f"filter_genes {tmp}/genes {tmp}/universe {tmp}/used {tmp}/missing"],
                       cwd=REPO, check=True)
        return (tmp / "used").read_text(), (tmp / "missing").read_text()

    def test_exact_ids_and_crlf(self):
        self.assertEqual(self.filter("c1\tAT1\r\nc1 AT2\nc1\tAT10\nc2\tAT1.1\n\n"),
                         ("c1\tAT1\nc1\tAT2\n", "c1\tAT10\nc2\tAT1.1\n"))

    def test_ensembl_ids_match_whatever_their_version(self):
        used, missing = self.filter("c\tENSG01\nc\tENSMUSG02.9\nc\tENSG04.1\nc\tSolyc01g1\nc\tENSG03.1\n",
                                    "ENSG01.7\nENSMUSG02\nENSG04.2\nSolyc01g1.2\n")
        self.assertEqual(used, "c\tENSG01.7\nc\tENSMUSG02\nc\tENSG04.2\n")
        self.assertEqual(missing, "c\tSolyc01g1\nc\tENSG03.1\n")

    def test_plain_list_of_genes_is_one_cluster(self):
        # The engine reads pairs of words: without a cluster, AT1 AT2 would be gene AT2 in cluster AT1.
        self.assertEqual(self.filter("AT1\nAT2\n")[0], "genes\tAT1\ngenes\tAT2\n")

    def test_gene_first_and_extra_columns(self):
        self.assertEqual(self.filter("AT1\tc1\nAT2\tc1\n")[0], "c1\tAT1\nc1\tAT2\n")
        self.assertEqual(self.filter("c1\tAT2\ta note\n")[0], "c1\tAT2\n")
        self.assertEqual(self.filter("AT1\t\n")[0], "genes\tAT1\n")       # spreadsheets leave empty columns

    def test_the_column_order_is_decided_once_for_the_whole_list(self):
        # A regulon list: the cluster is itself an indexed gene, one target is not indexed.
        # Reading that row backwards would invent a cluster named after the target.
        universe = "AT1\nAT2\nAT10\n"
        used, missing = self.filter("AT1\tAT2\nAT1\tAT10\nAT1\tNOPE\n", universe)
        self.assertEqual(used, "AT1\tAT2\nAT1\tAT10\n")
        self.assertEqual(missing, "AT1\tNOPE\n")
        # Genes first: a row whose gene is unknown is missing, whatever its cluster is called.
        used, missing = self.filter("AT1\tc1\nAT2\tc1\nNOPE\tAT10\n", universe)
        self.assertEqual(used, "c1\tAT1\nc1\tAT2\n")
        self.assertEqual(missing, "NOPE\tAT10\n")

    def test_a_byte_order_mark_is_not_part_of_the_first_name(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "universe").write_bytes(b"\xef\xbb\xbfAT1\nAT2\n")
        for genes, expected in ((b"\xef\xbb\xbfcA\tAT1\ncA\tAT2\n", "cA\tAT1\ncA\tAT2\n"),
                                (b"\xef\xbb\xbfAT1\nAT2\n", "genes\tAT1\ngenes\tAT2\n")):
            (tmp / "genes").write_bytes(genes)
            subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                            f"filter_genes {tmp}/genes {tmp}/universe {tmp}/used {tmp}/missing && "
                            f"has_indexed_gene <(head -1 {tmp}/genes) {tmp}/universe"],
                           cwd=REPO, check=True)
            self.assertEqual((tmp / "used").read_text(), expected)
            self.assertEqual((tmp / "missing").read_text(), "")

    def test_cluster_names_the_engine_cannot_hold(self):
        self.assertEqual(self.filter("guard cell\tAT1\nguard cell AT2\na/b\tAT1\n")[0],
                         "guard_cell\tAT1\nguard_cell\tAT2\na_b\tAT1\n")

    def test_clusters_that_would_share_a_name_are_rejected(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.filter("a b\tAT1\na_b\tAT2\n")

    def test_a_cluster_without_an_indexed_gene_is_reported(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "universe").write_text("AT1\nAT2\n")
        (tmp / "genes").write_text("kept\tAT1\nkept\tNOPE\nlost one\tNOPE\nlost one\tat2\n")
        done = subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                               f"filter_genes {tmp}/genes {tmp}/universe {tmp}/used {tmp}/missing"],
                              cwd=REPO, check=True, capture_output=True, text=True)
        self.assertEqual((tmp / "used").read_text(), "kept\tAT1\n")
        self.assertIn("lost_one", done.stderr)
        self.assertNotIn("kept", done.stderr)

    def test_empty_middle_tab_column_does_not_produce_empty_cluster(self):
        self.assertEqual(self.filter("AT1\t\tclA\nAT2\t\n")[0], "clA\tAT1\ngenes\tAT2\n")

    def test_crlf_list_still_counts_as_having_indexed_genes(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "universe").write_text("AT1\nENSG01.7\n")
        (tmp / "yes").write_bytes(b"c1\tAT1\r\n")
        (tmp / "version").write_bytes(b"c1\tENSG01\r\n")
        (tmp / "no").write_bytes(b"c1\tAT2\r\n")
        for name, expected in (("yes", 0), ("version", 0), ("no", 1)):
            done = subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                                   f"has_indexed_gene {tmp}/{name} {tmp}/universe"], cwd=REPO)
            self.assertEqual(done.returncode, expected, name)


class MotifTests(unittest.TestCase):
    MOTIF = "MOTIF {}\nletter-probability matrix: alength= 4 w= 1\n1 0 0 0\n"

    def test_names_that_would_share_or_break_a_hit_file_are_rejected(self):
        for names, message in ((["AbC", "aBc"], "twice"), (["NKX2/5"], "'/'")):
            tmp = Path(tempfile.mkdtemp())
            (tmp / "m.meme").write_text("".join(self.MOTIF.format(n) for n in names))
            done = subprocess.run([sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"),
                                   str(tmp / "IC.txt")], cwd=REPO, capture_output=True, text=True)
            self.assertNotEqual(done.returncode, 0)
            self.assertIn(message, done.stderr.splitlines()[-1])

    def test_an_indented_motif_line_is_read_as_the_scan_reads_it(self):
        # pmet_index takes the first word of a line, so the helpers must too.
        tmp = Path(tempfile.mkdtemp())
        (tmp / "m.meme").write_text("  MOTIF abc alt\nletter-probability matrix: alength= 4 w= 1\n1 0 0 0\n"
                                    "MOTIFS are not motifs\n")
        done = subprocess.run(["bash", "-c", "source scripts/workflows/common.sh; "
                               f"count_motifs {tmp}/m.meme; upper_motif_ids {tmp}/m.meme {tmp}/up.meme"],
                              cwd=REPO, capture_output=True, text=True)
        self.assertEqual((done.returncode, done.stdout.strip()), (0, "1"), done.stderr)
        self.assertEqual((tmp / "up.meme").read_text().splitlines()[0].split(), ["MOTIF", "ABC", "ALT"])
        self.assertEqual((tmp / "up.meme").read_text().splitlines()[3], "MOTIFS are not motifs")
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((tmp / "IC.txt").read_text().strip(), "ABC 2.0")

    def test_a_file_without_motifs_is_an_error_not_an_empty_ic_table(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "m.meme").write_text("MEME version 4\n\nALPHABET= ACGT\n")
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("no motifs", done.stderr)
        self.assertFalse((tmp / "IC.txt").exists())

    def test_ic_parser_handles_blank_lines_and_missing_width(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "m.meme").write_text(
            "MOTIF M1\nletter-probability matrix: alength= 4\n\n1 0 0 0\n0 1 0 0\n"
        )
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((tmp / "IC.txt").read_text().strip(), "M1 2.0 2.0")

    def test_rows_behind_a_blank_line_are_not_dropped_silently(self):
        # Without w=, the matrix ends at the first line that is not a row.
        tmp = Path(tempfile.mkdtemp())
        (tmp / "m.meme").write_text("MOTIF M1\nletter-probability matrix: alength= 4\n1 0 0 0\n\n0 1 0 0\n"
                                    "MOTIF M2\nletter-probability matrix: alength= 4\n1 0 0 0\n")
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("M1", done.stderr)
        self.assertIn("w=", done.stderr)
        # A log-odds matrix behind it is another matrix, not lost rows.
        (tmp / "m.meme").write_text("MOTIF M1\nletter-probability matrix: alength= 4\n1 0 0 0\n\n"
                                    "log-odds matrix: alength= 4 w= 1\n1 2 3 4\n")
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((tmp / "IC.txt").read_text().strip(), "M1 2.0")

    def test_ic_of_a_count_matrix_is_that_of_its_frequencies(self):
        # The scan normalises rows, so the information content must too.
        tmp = Path(tempfile.mkdtemp())
        head = "MOTIF {}\nletter-probability matrix: alength= 4 w= 2\n"
        (tmp / "m.meme").write_text(head.format("P") + "0.7 0.1 0.1 0.1\n0.25 0.25 0.25 0.25\n"
                                    + head.format("C") + "14 2 2 2\n25 25 25 25\n")
        done = subprocess.run(
            [sys.executable, "scripts/indexing/calculate_ic_from_meme.py", str(tmp / "m.meme"), str(tmp / "IC.txt")],
            cwd=REPO, capture_output=True, text=True,
        )
        self.assertEqual(done.returncode, 0, done.stderr)
        rows = {line.split()[0]: [float(v) for v in line.split()[1:]] for line in (tmp / "IC.txt").read_text().splitlines()}
        for got, expected in zip(rows["C"], rows["P"]):
            self.assertAlmostEqual(got, expected, places=12)
        self.assertLess(max(rows["C"]), 2.0000001)
        self.assertIn("C", done.stderr)          # the user is told the rows were not probabilities
        self.assertNotIn("P", done.stderr)

    def test_index_may_lack_motifs_without_a_hit(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "fimohits").mkdir()
        (tmp / "fimohits" / "A.txt").write_text("A\tg\t1\t2\t+\t1\t0.1\n")
        for name, text in (("IC.txt", "A 1 1\nB 1 1\n"), ("binomial_thresholds.txt", "A\t0.1\n"),
                           ("universe.txt", "g\n"), ("promoter_lengths.txt", "g\t100\n")):
            (tmp / name).write_text(text)
        check = [sys.executable, "scripts/indexing/check_homotypic_contract.py", str(tmp)]
        self.assertEqual(subprocess.run(check, cwd=REPO, capture_output=True).returncode, 0)
        (tmp / "IC.txt").write_text("B 1 1\n")
        self.assertNotEqual(subprocess.run(check, cwd=REPO, capture_output=True).returncode, 0)


class OutputSafetyTests(unittest.TestCase):
    def fresh(self, path):
        return subprocess.run(["bash", "-c", 'source scripts/workflows/common.sh; fresh_dir "$1"', "_", str(path)],
                              cwd=REPO, capture_output=True, text=True)

    def test_a_directory_pmet_did_not_write_is_left_alone(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "thesis.txt").write_text("keep")
        done = self.fresh(tmp)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("refusing", done.stderr)
        self.assertEqual((tmp / "thesis.txt").read_text(), "keep")

    def test_new_empty_and_previous_outputs_are_reset(self):
        out = Path(tempfile.mkdtemp()) / "run"
        self.assertEqual(self.fresh(out).returncode, 0)
        (out / "stale").write_text("x")
        self.assertEqual(self.fresh(out).returncode, 0)
        self.assertEqual([p.name for p in out.iterdir()], [".pmet-output"])

    def test_other_files_beside_the_results_and_inputs_survive(self):
        out = Path(tempfile.mkdtemp())
        (out / "universe.txt").write_text("a file that merely looks like an index")
        self.assertIn("refusing", self.fresh(out).stderr)
        run = out / "run"
        self.fresh(run)
        (run / "genes.txt").write_text("AT1")
        done = subprocess.run(["bash", "-c", 'source scripts/workflows/common.sh; fresh_dir "$1" "$1/genes.txt"', "_",
                               str(run)], cwd=REPO, capture_output=True, text=True)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual((run / "genes.txt").read_text(), "AT1")

    def test_pairing_does_not_overwrite_its_gene_list(self):
        genes = Path(tempfile.mkdtemp()) / "genes_used_PMET.txt"
        genes.write_text("c\tAT1\n")
        done = subprocess.run(["bash", "scripts/workflows/pair.sh", "-d", "data/examples/index", "-g", str(genes),
                               "-o", str(genes.parent)], cwd=REPO, capture_output=True, text=True)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(genes.read_text(), "c\tAT1\n")

    def test_numbers_are_checked(self):
        for bad in (["0", "1", "0.05", "4", "1"], ["5", "1", "5", "4", "1"], ["5", "1", "0.05", "-3", "1"]):
            done = subprocess.run(["bash", "-c", 'source scripts/workflows/common.sh; check_numbers "$@"', "_", *bad],
                                  cwd=REPO, capture_output=True)
            self.assertNotEqual(done.returncode, 0, bad)

    def test_misspelled_species_is_rejected(self):
        done = subprocess.run(["bash", "scripts/fetch_data.sh", "Zea_may"], cwd=REPO, capture_output=True, text=True)
        self.assertEqual(done.returncode, 2)
        self.assertIn("unknown species", done.stderr)

    def test_sweep_rejects_grid_overrides_and_duplicate_gene_list_names(self):
        out = Path(tempfile.mkdtemp()) / "sweep"
        for extra in (["-p", "100"], ["--length=100"], ["-k", "2"], ["-n", "10"], ["-o", str(out / "other")], ["-t", "1"]):
            done = subprocess.run(
                ["bash", "scripts/workflows/sweep.sh", "-o", str(out), "--", *extra],
                cwd=REPO, capture_output=True, text=True,
            )
            self.assertNotEqual(done.returncode, 0, extra)
            self.assertIn("set by sweep", done.stderr)

        tmp = Path(tempfile.mkdtemp())
        (tmp / "a").mkdir(); (tmp / "b").mkdir()
        g1 = tmp / "a" / "same.txt"; g1.write_text("c1\tG1\n")
        g2 = tmp / "b" / "same.txt"; g2.write_text("c1\tG2\n")
        env = dict(os.environ, LENGTHS="100", MAXKS="1", TOPNS="10", GENES=f"{g1} {g2}")
        done = subprocess.run(
            ["bash", "scripts/workflows/sweep.sh", "-o", str(out)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("different file names", done.stderr)


@unittest.skipUnless((REPO / "build" / "pmet_pair").exists(), "run 'make build' first")
class ThreadCountTests(unittest.TestCase):
    def test_more_threads_than_comparisons_changes_nothing(self):
        demo = "data/examples/index"
        tables = []
        for threads in ("1", "64"):
            out = Path(tempfile.mkdtemp()) / "run"
            subprocess.run(["bash", "scripts/workflows/pair.sh", "-d", demo, "-g", "data/examples/genes.txt",
                            "-o", str(out), "-t", threads], cwd=REPO, check=True, capture_output=True)
            tables.append((out / "motif_output.txt").read_text().splitlines())
        self.assertEqual(len(set(tables[0])), len(tables[0]))
        self.assertEqual(tables[0], tables[1])

    def test_bonferroni_columns_count_the_tests(self):
        demo = "data/examples/index"
        out = Path(tempfile.mkdtemp()) / "run"
        subprocess.run(["bash", "scripts/workflows/pair.sh", "-d", demo, "-g", "data/examples/genes.txt", "-o", str(out)],
                       cwd=REPO, check=True, capture_output=True)
        rows = [line.split("\t") for line in (out / "motif_output.txt").read_text().splitlines()[1:]]
        pairs = len({(r[1], r[2]) for r in rows})
        for r in rows:
            for column, tests in ((8, pairs), (9, len(rows))):
                self.assertAlmostEqual(float(r[column]), min(1, float(r[6]) * tests), places=7)


class RunRecordTests(unittest.TestCase):
    def test_counts_parameters_and_checksums(self):
        tmp = Path(tempfile.mkdtemp())
        header = "Cluster\tMotif 1\tAdjusted p-value (Bonf)\n"
        (tmp / "motif_output.txt").write_text(header + "c\tm\t0.01\n" + header + "c\tn\t1\n")
        (tmp / "IC.txt").write_text("m 1\nn 1\n")
        (tmp / "genes_used_PMET.txt").write_text("c\tg\n")
        data = record("pair", tmp, tmp, ["ic_threshold=4", f"input:genes={tmp}/genes_used_PMET.txt"])
        self.assertEqual(data["counts"]["tests"], 2)
        self.assertEqual(data["counts"]["significant"], 1)
        self.assertEqual(data["counts"]["motifs"], 2)
        self.assertEqual(data["parameters"], {"ic_threshold": "4"})
        self.assertEqual(len(data["inputs"]["genes"]["sha256"]), 64)
        json.dumps(data)


if __name__ == "__main__":
    unittest.main()
