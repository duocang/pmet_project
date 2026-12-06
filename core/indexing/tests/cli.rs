//! End-to-end runs of the binary against the golden fixtures of the repository.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn golden() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/oracle/golden/edge")
}

/// A fresh directory below Cargo's temporary directory.
fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}-{}", std::process::id()));
    if dir.exists() {
        std::fs::remove_dir_all(&dir).unwrap();
    }
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn index(fasta: &Path, lengths: &Path, out: &Path, extra: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_pmet_index"))
        .arg("--bgfile")
        .arg(golden().join("bg.txt"))
        .args(["--thresh", "0.01", "--topk", "5", "--topn", "4"])
        .args(extra)
        .arg("--oc")
        .arg(out)
        .arg(golden().join("motifs.meme"))
        .arg(fasta)
        .arg(lengths)
        .output()
        .unwrap()
}

/// Names and contents of every output file.
fn snapshot(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut files = vec![(
        "binomial_thresholds.txt".to_string(),
        std::fs::read(dir.join("binomial_thresholds.txt")).unwrap(),
    )];
    for entry in std::fs::read_dir(dir.join("fimohits")).unwrap() {
        let entry = entry.unwrap();
        files.push((
            entry.file_name().to_string_lossy().into_owned(),
            std::fs::read(entry.path()).unwrap(),
        ));
    }
    files.sort();
    files
}

#[test]
fn reproduces_the_golden_outputs_with_any_thread_count() {
    let cases: [(&str, &[&str]); 3] = [
        ("expected_text", &["--text-output"]),
        ("expected_bin", &[]),
        ("expected_text_norc", &["--text-output", "--norc"]),
    ];
    let dir = scratch("golden");
    for (expected, options) in cases {
        for threads in ["1", "3", "16"] {
            let out = dir.join(format!("{expected}-{threads}"));
            let mut extra = options.to_vec();
            extra.extend(["--threads", threads]);
            let run = index(
                &golden().join("seqs.fa"),
                &golden().join("lengths.txt"),
                &out,
                &extra,
            );
            assert!(run.status.success(), "{run:?}");
            assert_eq!(
                snapshot(&out),
                snapshot(&golden().join(expected)),
                "{expected} with {threads} threads"
            );
        }
    }
}

#[test]
fn duplicate_records_are_ignored_with_one_warning() {
    let dir = scratch("duplicates");
    let original = std::fs::read_to_string(golden().join("seqs.fa")).unwrap();
    // The fixture already repeats one name. Repeat two more, with sequences that
    // would add hits if they were used.
    let doubled = format!("{original}>short\nGATCGATCGATCGATC\n>long again\nACGTTGCAACCGTAGC\n");
    let fasta = dir.join("seqs.fa");
    std::fs::write(&fasta, doubled).unwrap();
    let out = dir.join("out");
    let run = index(
        &fasta,
        &golden().join("lengths.txt"),
        &out,
        &["--text-output"],
    );
    assert!(run.status.success(), "{run:?}");
    let warnings = String::from_utf8_lossy(&run.stderr);
    let repeated: Vec<_> = warnings.lines().filter(|l| l.contains("repeat")).collect();
    assert_eq!(repeated.len(), 1, "{warnings}");
    assert!(
        repeated[0].contains("warning: ignored 3 record(s)"),
        "{warnings}"
    );
    assert_eq!(snapshot(&out), snapshot(&golden().join("expected_text")));
}

#[test]
fn failures_exit_with_a_message() {
    let dir = scratch("failures");
    let seqs = golden().join("seqs.fa");
    let lengths = golden().join("lengths.txt");
    let missing = dir.join("missing");
    // A directory where a hit file should go makes writing fail.
    let blocked = dir.join("blocked");
    std::fs::create_dir_all(blocked.join("fimohits/PALIN.bin")).unwrap();
    for run in [
        index(&missing, &lengths, &dir.join("a"), &[]),
        index(&seqs, &missing, &dir.join("b"), &[]),
        index(&seqs, &lengths, &blocked, &[]),
        index(&seqs, &lengths, &dir.join("c"), &["--no-such-option"]),
    ] {
        assert_eq!(run.status.code(), Some(1), "{run:?}");
        let message = String::from_utf8_lossy(&run.stderr);
        assert!(message.contains("error: "), "{message}");
    }
}

#[test]
fn zero_probabilities_without_pseudocounts_are_warned_about() {
    let dir = scratch("pseudo");
    let (seqs, lengths) = (golden().join("seqs.fa"), golden().join("lengths.txt"));
    let about = |run: &Output| {
        String::from_utf8_lossy(&run.stderr)
            .lines()
            .filter(|l| l.contains("--motif-pseudo"))
            .count()
    };
    let run = index(&seqs, &lengths, &dir.join("zero"), &["--motif-pseudo", "0"]);
    assert!(run.status.success(), "{run:?}");
    assert_eq!(about(&run), 1, "{run:?}");
    let run = index(&seqs, &lengths, &dir.join("default"), &[]);
    assert_eq!(about(&run), 0, "{run:?}");
}

#[test]
fn a_single_strand_index_is_marked_in_the_binary_header() {
    let dir = scratch("strands");
    let (seqs, lengths) = (golden().join("seqs.fa"), golden().join("lengths.txt"));
    for (extra, flag) in [(&["--norc"][..], 1u8), (&[][..], 0)] {
        let out = dir.join(format!("flag{flag}"));
        let run = index(&seqs, &lengths, &out, extra);
        assert!(run.status.success(), "{run:?}");
        let files = snapshot(&out);
        let hits: Vec<_> = files.iter().filter(|(n, _)| n.ends_with(".bin")).collect();
        assert!(!hits.is_empty());
        for (name, bytes) in hits {
            assert_eq!(bytes[20..24], [flag, 0, 0, 0], "{name}");
        }
    }
}

/// Three sequences with the same hit and length score the same: the name must
/// not decide which of them a top two keeps.
#[test]
fn sequences_tied_at_the_top_n_cut_are_all_kept() {
    let dir = scratch("ties");
    let site = "TTTTTACGTACGTTTTTTTTTTTTTTTTTT";
    std::fs::write(
        dir.join("m.meme"),
        "MOTIF M\nletter-probability matrix: alength= 4 w= 8\n\
         1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n",
    )
    .unwrap();
    // "best" has two sites and scores better than the three tied ones.
    std::fs::write(
        dir.join("s.fa"),
        format!(">c\n{site}\n>a\n{site}\n>best\n{site}{site}\n>b\n{site}\n"),
    )
    .unwrap();
    std::fs::write(dir.join("s.len"), "a 30\nb 30\nc 30\nbest 60\n").unwrap();
    std::fs::write(dir.join("bg"), "A 0.25\nC 0.25\nG 0.25\nT 0.25\n").unwrap();
    let names = |top_n: &str| {
        let out = dir.join(format!("top{top_n}"));
        let run = Command::new(env!("CARGO_BIN_EXE_pmet_index"))
            .args(["--text-output", "--topn", top_n, "--bgfile"])
            .arg(dir.join("bg"))
            .arg("--oc")
            .arg(&out)
            .args([dir.join("m.meme"), dir.join("s.fa"), dir.join("s.len")])
            .output()
            .unwrap();
        assert!(run.status.success(), "{run:?}");
        let hits = std::fs::read_to_string(out.join("fimohits/M.txt")).unwrap();
        let mut names: Vec<String> = hits
            .lines()
            .map(|l| l.split('\t').nth(1).unwrap().to_string())
            .collect();
        names.dedup();
        (names, std::fs::read_to_string(out.join("binomial_thresholds.txt")).unwrap())
    };
    let (two, threshold_two) = names("2");
    assert_eq!(two, ["best", "a", "b", "c"]);
    // The cut falls inside the tie either way, so the threshold is the same.
    let (three, threshold_three) = names("3");
    assert_eq!((three, threshold_three), (two, threshold_two));
    assert_eq!(names("1").0, ["best"]);
}

/// The same site on 104 bases, once whole and once in five pieces of 20 joined
/// by N. A window of 8 fits 97 times in the first and 5 * 13 = 65 times in the
/// second, so the second scores better and is the one a top one keeps.
#[test]
fn only_windows_that_can_be_scanned_count_as_sites() {
    let dir = scratch("sites");
    let t = "T".repeat(20);
    let piece = format!("TTTTTACGTACGT{}", "T".repeat(7));
    std::fs::write(
        dir.join("m.meme"),
        "MOTIF M\nletter-probability matrix: alength= 4 w= 8\n\
         1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n1 0 0 0\n0 1 0 0\n0 0 1 0\n0 0 0 1\n",
    )
    .unwrap();
    std::fs::write(
        dir.join("s.fa"),
        format!(">whole\n{piece}{t}{t}{t}{t}TTTT\n>pieces\n{piece}N{t}N{t}N{t}N{t}\n"),
    )
    .unwrap();
    std::fs::write(dir.join("s.len"), "whole 104\npieces 104\n").unwrap();
    std::fs::write(dir.join("bg"), "A 0.25\nC 0.25\nG 0.25\nT 0.25\n").unwrap();
    let out = dir.join("out");
    let run = Command::new(env!("CARGO_BIN_EXE_pmet_index"))
        .args(["--text-output", "--topn", "1", "--bgfile"])
        .arg(dir.join("bg"))
        .arg("--oc")
        .arg(&out)
        .args([dir.join("m.meme"), dir.join("s.fa"), dir.join("s.len")])
        .output()
        .unwrap();
    assert!(run.status.success(), "{run:?}");
    let hits = std::fs::read_to_string(out.join("fimohits/M.txt")).unwrap();
    assert!(hits.starts_with("M\tpieces\t6\t13\t+"), "{hits}");
    assert_eq!(hits.lines().count(), 1);
    // 1 - (1 - p)^130 for the reported p = 1.525878906e-05, to ten digits.
    let threshold = std::fs::read_to_string(out.join("binomial_thresholds.txt")).unwrap();
    assert_eq!(threshold, "M\t1.981691563000000e-03\n");
    // Only the sequence with ambiguous bases is listed.
    let segments = std::fs::read_to_string(out.join("segments.txt")).unwrap();
    assert_eq!(segments, "pieces\t104\t20,20,20,20,20\n");
    // A rerun on sequences without ambiguous bases leaves no stale table.
    std::fs::write(dir.join("s.fa"), format!(">whole\n{piece}{t}{t}{t}{t}TTTT\n")).unwrap();
    std::fs::write(dir.join("s.len"), "whole 104\n").unwrap();
    let run = Command::new(env!("CARGO_BIN_EXE_pmet_index"))
        .arg("--bgfile")
        .arg(dir.join("bg"))
        .arg("--oc")
        .arg(&out)
        .args([dir.join("m.meme"), dir.join("s.fa"), dir.join("s.len")])
        .output()
        .unwrap();
    assert!(run.status.success(), "{run:?}");
    assert!(!out.join("segments.txt").exists());
}
