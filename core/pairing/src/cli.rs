//! Command line parsing.

use std::ffi::OsString;
use std::path::PathBuf;

use crate::Result;

pub const USAGE: &str = "\
Usage: pmet_pair [options]
  -d DIR   index directory (default .)
  -g FILE  gene list (default input.txt, not relative to -d)
  -i F     IC threshold (default 4)
  -t N     threads, N >= 1 (default 16)
  -p NAME  promoter lengths, relative to -d (default promoter_lengths.txt)
  -b NAME  binomial thresholds, relative to -d (default binomial_thresholds.txt)
  -c NAME  IC values, relative to -d (default IC.txt)
  -f NAME  hit directory, relative to -d (default fimohits/)
  -o DIR   output directory (default ./); writes DIR/temp_results.txt
  -s FILE  accepted and ignored
  -h       this help
DIR/segments.txt of the index, if there, lists the sequences with ambiguous bases.
";

#[derive(Debug)]
pub struct Options {
    pub index_dir: PathBuf,
    pub genes_file: PathBuf,
    pub ic_threshold: f64,
    pub threads: usize,
    pub promoter_name: PathBuf,
    pub threshold_name: PathBuf,
    pub ic_name: PathBuf,
    pub hits_name: PathBuf,
    pub out_dir: PathBuf,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            index_dir: ".".into(),
            genes_file: "input.txt".into(),
            ic_threshold: 4.0,
            threads: 16,
            promoter_name: "promoter_lengths.txt".into(),
            threshold_name: "binomial_thresholds.txt".into(),
            ic_name: "IC.txt".into(),
            hits_name: "fimohits/".into(),
            out_dir: "./".into(),
        }
    }
}

#[derive(Debug)]
pub enum Command {
    Help,
    Run(Box<Options>),
}

/// Parses the arguments that follow the program name.
pub fn parse<I: IntoIterator<Item = OsString>>(args: I) -> Result<Command> {
    let mut opts = Options::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let flag = arg.to_str().unwrap_or("");
        if flag == "-h" {
            return Ok(Command::Help);
        }
        if !matches!(
            flag,
            "-d" | "-g" | "-i" | "-t" | "-p" | "-b" | "-c" | "-f" | "-o" | "-s"
        ) {
            return Err(format!("unknown option '{}'", arg.to_string_lossy()));
        }
        let value = args
            .next()
            .ok_or_else(|| format!("option '{flag}' requires a value"))?;
        let bad = || {
            format!(
                "invalid value '{}' for option '{flag}'",
                value.to_string_lossy()
            )
        };
        let text = value.to_str();
        match flag {
            "-d" => opts.index_dir = value.into(),
            "-g" => opts.genes_file = value.into(),
            "-p" => opts.promoter_name = value.into(),
            "-b" => opts.threshold_name = value.into(),
            "-c" => opts.ic_name = value.into(),
            "-f" => opts.hits_name = value.into(),
            "-o" => opts.out_dir = value.into(),
            "-s" => {}
            "-i" => {
                opts.ic_threshold = text
                    .and_then(|s| s.parse::<f64>().ok())
                    .filter(|v| v.is_finite())
                    .ok_or_else(bad)?;
            }
            "-t" => {
                opts.threads = text
                    .and_then(|s| s.parse::<usize>().ok())
                    .filter(|&v| v >= 1)
                    .ok_or_else(bad)?;
            }
            _ => unreachable!("flag list and match arms agree"),
        }
    }
    Ok(Command::Run(Box::new(opts)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(args: &[&str]) -> Result<Command> {
        parse(args.iter().map(OsString::from))
    }

    fn options(args: &[&str]) -> Options {
        match run(args) {
            Ok(Command::Run(o)) => *o,
            other => panic!("expected options, got {other:?}"),
        }
    }

    #[test]
    fn defaults_and_values() {
        let o = options(&[]);
        assert_eq!((o.threads, o.ic_threshold), (16, 4.0));
        let o = options(&["-t", "3", "-i", "2.5", "-s", "log", "-o", "out"]);
        assert_eq!((o.threads, o.ic_threshold), (3, 2.5));
        assert_eq!(o.out_dir, PathBuf::from("out"));
    }

    #[test]
    fn rejects_bad_input() {
        for args in [
            &["-z"][..],
            &["file"],
            &["-t"],
            &["-t", "0"],
            &["-t", "four"],
            &["-t8"],
            &["-i", "nan"],
            &["-i", "inf"],
            &["-x", "2"],
            &["-m", "-1"],
        ] {
            assert!(run(args).is_err(), "{args:?}");
        }
        assert!(matches!(run(&["-h"]), Ok(Command::Help)));
    }
}
