//! Motif scanning and per-promoter homotypic scoring for PMET.
//!
//! The behaviour is defined by `docs/methods/indexing-spec.md`.

pub mod background;
pub mod cli;
pub mod engine;
pub mod error;
pub mod fasta;
pub mod lengths;
pub mod meme;
pub mod output;
pub mod pssm;
pub mod scan;
pub mod select;
pub mod text;

use std::ffi::OsString;
use std::io::Write;
use std::time::Instant;

pub use error::{Error, Result};

use cli::{Command, Options};

pub fn run_from_args(args: Vec<OsString>) -> Result<()> {
    match cli::parse(args)? {
        Command::Version => writeln!(std::io::stdout(), "{}", env!("CARGO_PKG_VERSION"))
            .map_err(|e| Error::new(format!("cannot write to stdout: {e}"))),
        Command::Run(options) => run(&options),
    }
}

/// Progress and warning messages on stderr. A closed stderr is not an error.
fn say(message: std::fmt::Arguments) {
    let _ = writeln!(std::io::stderr(), "{message}");
}

fn thread_count(requested: Option<usize>) -> usize {
    requested
        .or_else(|| {
            let value = std::env::var("OMP_NUM_THREADS").ok()?;
            value.trim().parse().ok().filter(|&n| n > 0)
        })
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, usize::from))
}

pub fn run(options: &Options) -> Result<()> {
    let started = Instant::now();
    let progress = options.verbosity > 1;

    let motifs = meme::read(&options.motifs)?;
    let background = background::read(&options.background, options.both_strands)?;
    let sequences = fasta::read(&options.sequences)?;
    if sequences.duplicates > 0 {
        say(format_args!(
            "warning: ignored {} record(s) in {} that repeat an earlier sequence name",
            sequences.duplicates,
            options.sequences.display()
        ));
    }
    let matched = lengths::read(&options.lengths, &sequences.records)?;
    if matched.mismatches > 0 {
        say(format_args!(
      "warning: {} of {} sequences differ in length from {}; the listed lengths are used for scoring",
      matched.mismatches,
      sequences.records.len(),
      options.lengths.display()
    ));
    }

    for id in &options.selected {
        if !motifs.iter().any(|m| &m.id == id) {
            say(format_args!("warning: no motif named '{id}'"));
        }
    }
    let chosen: Vec<&meme::Motif> = motifs
        .iter()
        .filter(|m| options.selected.is_empty() || options.selected.contains(&m.id))
        .collect();

    if options.pseudo == 0.0 {
        let zeros = chosen
            .iter()
            .filter(|m| m.rows.iter().flatten().any(|&p| p == 0.0))
            .count();
        if zeros > 0 {
            say(format_args!(
                "warning: {zeros} motif(s) hold a probability of 0 and --motif-pseudo is 0: \
                 a base such a motif never shows scores 0, above one it shows rarely"
            ));
        }
    }

    let directory = options.output.join("fimohits");
    std::fs::create_dir_all(&directory)
        .map_err(|e| Error::io("create directory", &directory, e))?;

    let threads = thread_count(options.threads).min(chosen.len()).max(1);
    if progress {
        say(format_args!(
            "scanning {} sequences ({} unambiguous bases) with {} motifs on {threads} threads",
            sequences.records.len(),
            sequences.codes.len(),
            chosen.len()
        ));
    }

    let segment_table = sequences.segment_table();
    let kmers = scan::kmer_codes(&sequences.codes);
    let name_ranks = engine::name_ranks(&sequences);
    let mut inputs = engine::Inputs {
        sequences,
        kmers,
        lengths: matched.lengths,
        name_ranks,
        background,
    };
    // Only the block codes are needed from here on.
    inputs.sequences.codes = Vec::new();

    // Thresholds are written last and renamed into place, so an index that has
    // them is complete; those of an earlier run must not survive a failure, nor
    // should stale hit files from an earlier run remain for 0-hit motifs.
    let threshold_path = options.output.join("binomial_thresholds.txt");
    let segment_path = options.output.join("segments.txt");
    for path in [&threshold_path, &segment_path] {
        match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(Error::io("remove", path, e))
            }
            _ => {}
        }
    }
    if let Ok(entries) = std::fs::read_dir(&directory) {
        for entry in entries {
            let entry = entry.map_err(|e| Error::io("read", &directory, e))?;
            let p = entry.path();
            if matches!(p.extension().and_then(|s| s.to_str()), Some("bin" | "txt")) {
                std::fs::remove_file(&p).map_err(|e| Error::io("remove", &p, e))?;
            }
        }
    }

    let thresholds = engine::run(&chosen, &inputs, options, &directory, threads)?;

    let mut table = Vec::new();
    for (motif, threshold) in chosen.iter().zip(&thresholds) {
        match threshold {
            Some(value) => {
                table.extend_from_slice(motif.id.as_bytes());
                table.push(b'\t');
                output::push_scientific(&mut table, *value, 15);
                table.push(b'\n');
            }
            None => say(format_args!("warning: motif '{}' has no hits", motif.id)),
        }
    }
    // Pairing rescores with the same site counts, so it needs to know which
    // sequences hold ambiguous bases. Without any, there is no table.
    if !segment_table.is_empty() {
        output::write_file(&segment_path, &[&segment_table])?;
    }
    let partial = options.output.join("binomial_thresholds.txt.partial");
    output::write_file(&partial, &[&table])?;
    std::fs::rename(&partial, &threshold_path)
        .map_err(|e| Error::io("rename", &threshold_path, e))?;
    if progress {
        say(format_args!(
            "done in {:.2} s",
            started.elapsed().as_secs_f64()
        ));
    }
    Ok(())
}
