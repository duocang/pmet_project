//! PMET pairing: motif pair co-occurrence enrichment.
//! The behaviour is defined by `docs/methods/pairing-spec.md`.

mod cli;
mod engine;
mod hits;
mod inputs;
mod output;
mod overlap;
mod parallel;
mod stats;
mod text;

use std::io::Write;
use std::process::ExitCode;
use std::time::Instant;

pub type Result<T> = std::result::Result<T, String>;

/// Progress and error messages; a closed stderr must not stop the run.
fn report(message: std::fmt::Arguments) {
    let _ = writeln!(std::io::stderr(), "{message}");
}

fn run(opts: &cli::Options) -> Result<()> {
    let start = Instant::now();
    output::remove_previous(&opts.out_dir)?;
    let in_index = |name: &std::path::Path| opts.index_dir.join(name);
    let mut universe = inputs::Universe::load(&in_index(&opts.promoter_name))?;
    universe.load_segments(&opts.index_dir.join("segments.txt"))?;
    let thresholds = inputs::load_thresholds(&in_index(&opts.threshold_name))?;
    let ic = inputs::load_ic(&in_index(&opts.ic_name))?;
    let clusters = inputs::Clusters::load(&opts.genes_file, &universe)?;
    let motifs = hits::load(
        &in_index(&opts.hits_name),
        opts.threads,
        &universe,
        &ic,
        &thresholds,
    )?;
    if motifs.len() < 2 {
        return Err(format!(
            "pairing needs at least two motifs with hits, the index has {}",
            motifs.len()
        ));
    }
    // A binary index says when it was scanned with --norc and is rescored over
    // one strand. A text index, or a binary one of an older pmet_index, cannot
    // say so and is rescored over both.
    if hits::forward_only_but_unmarked(&motifs) {
        report(format_args!(
            "warning: every hit is on the + strand, but the index is not marked as built with \
             --norc; such an index is not supported and gives wrong results"
        ));
    }
    let pairs = motifs.len() * (motifs.len() - 1) / 2;
    report(format_args!(
        "{} genes, {} clusters, {} motifs, {pairs} pairs; loaded in {:.2} s",
        universe.len(),
        clusters.len(),
        motifs.len(),
        start.elapsed().as_secs_f64()
    ));

    let mut file = output::PendingFile::create(&opts.out_dir)?;
    let settings = engine::Settings {
        threads: opts.threads,
        ic_threshold: opts.ic_threshold,
    };
    let results = engine::run(&universe, &clusters, &motifs, &settings)?;
    report(format_args!(
        "pairs evaluated at {:.2} s",
        start.elapsed().as_secs_f64()
    ));
    output::write(
        &mut file,
        opts.threads,
        &universe,
        &clusters,
        &motifs,
        &results,
    )?;
    file.commit()?;
    report(format_args!(
        "done in {:.2} s",
        start.elapsed().as_secs_f64()
    ));
    Ok(())
}

fn main() -> ExitCode {
    match cli::parse(std::env::args_os().skip(1)) {
        Ok(cli::Command::Help) => match std::io::stdout().write_all(cli::USAGE.as_bytes()) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        },
        Ok(cli::Command::Run(opts)) => match run(&opts) {
            Ok(()) => ExitCode::SUCCESS,
            Err(message) => {
                report(format_args!("error: {message}"));
                ExitCode::FAILURE
            }
        },
        Err(message) => {
            report(format_args!("error: {message}"));
            let _ = std::io::stderr().write_all(cli::USAGE.as_bytes());
            ExitCode::from(2)
        }
    }
}
