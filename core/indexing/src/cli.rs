//! Command line parsing.

use std::ffi::OsString;
use std::path::PathBuf;

use crate::error::{Error, Result};

pub const USAGE: &str =
    "usage: pmet_index [options] <motif.meme> <sequences.fa> <promoter_lengths.txt>
  --bgfile F | --bfile F   0-order background file (required)
  --thresh F               site p-value threshold (default 1e-4)
  --topk K                 non-overlapping hits kept per promoter (default 5)
  --topn N                 promoters kept per motif (default 5000)
  --motif-pseudo F         pseudocount (default 0.1)
  --oc DIR | --o DIR       output directory (default fimo_out)
  --text-output            write text fimohits instead of binary
  --poisson                score with the Poisson tail
  --norc                   scan the forward strand only
  --motif ID               process only this motif (repeatable)
  --threads T              worker threads (default OMP_NUM_THREADS or all cores)
  --verbosity N            N <= 1 prints only warnings and errors
  --no-qvalue --text --skip-matched-sequence   accepted and ignored
  --version";

#[derive(Debug)]
pub struct Options {
    pub motifs: PathBuf,
    pub sequences: PathBuf,
    pub lengths: PathBuf,
    pub background: PathBuf,
    pub threshold: f64,
    pub top_k: usize,
    pub top_n: usize,
    pub pseudo: f64,
    pub output: PathBuf,
    pub text: bool,
    pub poisson: bool,
    pub both_strands: bool,
    pub selected: Vec<String>,
    pub threads: Option<usize>,
    pub verbosity: u64,
}

#[derive(Debug)]
pub enum Command {
    Run(Box<Options>),
    Version,
}

pub fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Command> {
    let mut args = args.into_iter();
    let mut positional: Vec<PathBuf> = Vec::new();
    let mut background = None;
    let mut version = false;
    let mut o = Options {
        motifs: PathBuf::new(),
        sequences: PathBuf::new(),
        lengths: PathBuf::new(),
        background: PathBuf::new(),
        threshold: 1e-4,
        top_k: 5,
        top_n: 5000,
        pseudo: 0.1,
        output: PathBuf::from("fimo_out"),
        text: false,
        poisson: false,
        both_strands: true,
        selected: Vec::new(),
        threads: None,
        verbosity: 2,
    };
    while let Some(arg) = args.next() {
        let Some(name) = arg.to_str().filter(|a| a.len() > 1 && a.starts_with('-')) else {
            positional.push(arg.into());
            continue;
        };
        let mut value = || {
            args.next()
                .ok_or_else(|| Error::new(format!("option '{name}' needs a value")))
        };
        match name {
            "--bgfile" | "--bfile" => background = Some(PathBuf::from(value()?)),
            "--thresh" => o.threshold = non_negative(name, value()?)?,
            "--topk" => o.top_k = positive(name, value()?)?,
            "--topn" => o.top_n = positive(name, value()?)?,
            "--motif-pseudo" => o.pseudo = non_negative(name, value()?)?,
            "--oc" | "--o" => o.output = value()?.into(),
            "--text-output" => o.text = true,
            "--poisson" => o.poisson = true,
            "--norc" => o.both_strands = false,
            "--motif" => o.selected.push(string(name, value()?)?),
            "--threads" => o.threads = Some(positive(name, value()?)?),
            "--verbosity" => o.verbosity = number(name, value()?)?,
            "--no-qvalue" | "--text" | "--skip-matched-sequence" => {}
            "--version" => version = true,
            _ => return Err(Error::new(format!("unknown option '{name}'\n{USAGE}"))),
        }
    }
    if version {
        return Ok(Command::Version);
    }
    let Ok([motifs, sequences, lengths]) = <[PathBuf; 3]>::try_from(positional) else {
        return Err(Error::new(format!("expected three input files\n{USAGE}")));
    };
    o.motifs = motifs;
    o.sequences = sequences;
    o.lengths = lengths;
    o.background = background.ok_or_else(|| Error::new("--bgfile is required"))?;
    Ok(Command::Run(Box::new(o)))
}

fn string(name: &str, value: OsString) -> Result<String> {
    value
        .into_string()
        .map_err(|_| Error::new(format!("value of '{name}' is not valid UTF-8")))
}

fn number<T: std::str::FromStr>(name: &str, value: OsString) -> Result<T> {
    let value = string(name, value)?;
    value
        .parse()
        .map_err(|_| Error::new(format!("invalid number '{value}' for '{name}'")))
}

fn positive(name: &str, value: OsString) -> Result<usize> {
    match number(name, value)? {
        0 => Err(Error::new(format!("'{name}' must be at least 1"))),
        n => Ok(n),
    }
}

fn non_negative(name: &str, value: OsString) -> Result<f64> {
    let v: f64 = number(name, value)?;
    if v.is_finite() && v >= 0.0 {
        Ok(v)
    } else {
        Err(Error::new(format!("'{name}' must be a finite number >= 0")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(line: &str) -> Result<Command> {
        parse(line.split_whitespace().map(OsString::from))
    }

    #[test]
    fn parses_options_anywhere() {
        let Command::Run(o) = run(
            "m --bfile bg --topk 3 s --motif a --motif b --norc l --thresh 1e-3 --text --no-qvalue",
        )
        .unwrap() else {
            panic!("expected a run");
        };
        assert_eq!((o.top_k, o.top_n, o.threshold), (3, 5000, 1e-3));
        assert_eq!(o.selected, ["a", "b"]);
        assert!(!o.both_strands && !o.text);
        assert_eq!(o.lengths, PathBuf::from("l"));
        assert!(matches!(run("--version"), Ok(Command::Version)));
    }

    #[test]
    fn rejects_bad_command_lines() {
        for line in [
            "--bgfile b m s",
            "--bgfile b m s l x",
            "m s l",
            "--bgfile b --nope m s l",
            "--bgfile b --topk 0 m s l",
            "--bgfile b --topn -1 m s l",
            "--bgfile b --thresh abc m s l",
            "--bgfile b --thresh nan m s l",
            "--bgfile b --motif-pseudo -1 m s l",
            "--bgfile b --threads 0 m s l",
            "m s l --bgfile",
        ] {
            assert!(run(line).is_err(), "{line}");
        }
    }
}
