//! Parser for DNA motifs in the MEME text format.

use std::collections::HashSet;
use std::path::Path;

use crate::error::{Error, Result};
use crate::text;

/// Widest motif accepted; keeps integer scores and table sizes bounded.
pub const MAX_WIDTH: usize = 10_000;
const DEFAULT_NSITES: f64 = 20.0;

#[derive(Debug, Clone)]
pub struct Motif {
    pub id: String,
    pub nsites: f64,
    /// One row per position, probabilities in A, C, G, T order.
    pub rows: Vec<[f64; 4]>,
}

impl Motif {
    pub fn width(&self) -> usize {
        self.rows.len()
    }

    /// Base name of the per-motif output file.
    pub fn file_stem(&self) -> String {
        self.id
            .to_ascii_uppercase()
            .trim_start_matches('+')
            .to_string()
    }
}

struct Pending {
    id: String,
    line: usize,
    matrix: Option<(f64, Vec<[f64; 4]>)>,
}

struct Matrix {
    declared_width: Option<usize>,
    nsites: f64,
    rows: Vec<[f64; 4]>,
    line: usize,
}

pub fn read(path: &Path) -> Result<Vec<Motif>> {
    parse(&text::read_file(path)?, path)
}

pub fn parse(data: &[u8], path: &Path) -> Result<Vec<Motif>> {
    let mut motifs = Vec::new();
    let mut pending: Option<Pending> = None;
    let mut matrix: Option<Matrix> = None;
    // Set once a matrix without `w=` has ended, until the next motif: a row
    // from here on was meant for that matrix and would be lost.
    let mut ended_by_content = false;
    // Line and core symbols of an alphabet definition that is being read.
    let mut alphabet: Option<(usize, Vec<u8>)> = None;

    for (number, line) in text::lines(data) {
        if let Some((_, cores)) = alphabet.as_mut() {
            let line = without_quotes_and_comment(line);
            if text::tokens(&line).eq([&b"END"[..], b"ALPHABET"]) {
                check_cores(cores, path, number)?;
                alphabet = None;
            } else if !line.contains(&b'=') {
                // Core symbols; a complement follows a '~'. Lines with '=' name
                // ambiguous symbols, which are no matrix columns.
                for part in line.split(|&b| b == b'~') {
                    cores.extend(text::tokens(part).next().map(|symbol| match symbol {
                        [one] => *one,
                        _ => b'?',
                    }));
                }
            }
            continue;
        }
        if let Some(open) = matrix.as_mut() {
            let row = numeric_row(line);
            ended_by_content = open.declared_width.is_none();
            match open.declared_width {
                Some(width) if open.rows.len() < width => {
                    if open.rows.is_empty() && text::tokens(line).next().is_none() {
                        continue;
                    }
                    let row = row.ok_or_else(|| {
                        Error::at(
                            path,
                            number,
                            format!(
                                "expected row {} of {width} with 4 numeric probabilities",
                                open.rows.len() + 1
                            ),
                        )
                    })?;
                    open.rows.push(check_row(row, path, number)?);
                    continue;
                }
                Some(width) => {
                    if row.is_some() {
                        return Err(Error::at(
                            path,
                            number,
                            format!("matrix has more than w={width} rows"),
                        ));
                    }
                }
                None => {
                    if open.rows.is_empty() && text::tokens(line).next().is_none() {
                        continue;
                    }
                    if let Some(row) = row {
                        if open.rows.len() == MAX_WIDTH {
                            return Err(Error::at(
                                path,
                                number,
                                format!("motif is wider than {MAX_WIDTH}"),
                            ));
                        }
                        open.rows.push(check_row(row, path, number)?);
                        continue;
                    }
                }
            }
            close_matrix(&mut matrix, &mut pending, path)?;
        }

        let mut words = text::tokens(line);
        let Some(first) = words.next() else {
            continue;
        };
        if first == b"log-odds" {
            // Another matrix starts: its rows are its own.
            ended_by_content = false;
        }
        if ended_by_content && numeric_row(line).is_some() {
            return Err(Error::at(
                path,
                number,
                "a row of 4 numbers after the end of a matrix without w=: \
                 state w= or remove the line that interrupts the matrix",
            ));
        }
        if first == b"ALPHABET" && !line.contains(&b'=') {
            alphabet = Some((number, Vec::new()));
        } else if first.starts_with(b"ALPHABET") {
            check_alphabet(line, path, number)?;
        } else if first == b"MOTIF" {
            ended_by_content = false;
            finish_motif(pending.take(), &mut motifs, path)?;
            let id = words
                .next()
                .ok_or_else(|| Error::at(path, number, "MOTIF line without an identifier"))?;
            let id = std::str::from_utf8(id)
                .map_err(|_| Error::at(path, number, "motif identifier is not valid UTF-8"))?;
            if id.contains('/') {
                return Err(Error::at(
                    path,
                    number,
                    format!("motif identifier '{id}' contains '/'"),
                ));
            }
            let stem = id.trim_start_matches('+');
            if stem.is_empty() {
                return Err(Error::at(
                    path,
                    number,
                    format!("motif identifier '{id}' has no file name after stripping '+'"),
                ));
            }
            if stem.starts_with('.') {
                return Err(Error::at(
                    path,
                    number,
                    format!("motif identifier '{id}' starts with '.' (pairing skips hidden files)"),
                ));
            }
            if id.contains('\0') {
                return Err(Error::at(
                    path,
                    number,
                    "motif identifier contains a NUL byte",
                ));
            }
            pending = Some(Pending {
                id: id.to_string(),
                line: number,
                matrix: None,
            });
        } else if first == b"letter-probability" {
            match &pending {
                None => {
                    return Err(Error::at(
                        path,
                        number,
                        "probability matrix before any MOTIF line",
                    ))
                }
                Some(p) if p.matrix.is_some() => {
                    return Err(Error::at(
                        path,
                        number,
                        format!("motif '{}' has two probability matrices", p.id),
                    ));
                }
                Some(_) => matrix = Some(parse_header(line, path, number)?),
            }
        }
    }
    if let Some((line, _)) = alphabet {
        return Err(Error::at(
            path,
            line,
            "alphabet definition without an 'END ALPHABET' line",
        ));
    }
    close_matrix(&mut matrix, &mut pending, path)?;
    finish_motif(pending, &mut motifs, path)?;

    if motifs.is_empty() {
        return Err(Error::new(format!("{}: no motifs found", path.display())));
    }
    check_unique(&motifs, path)?;
    Ok(motifs)
}

fn check_alphabet(line: &[u8], path: &Path, number: usize) -> Result<()> {
    let compact: Vec<u8> = line
        .iter()
        .copied()
        .filter(|&b| !text::is_space(b))
        .collect();
    if compact == b"ALPHABET=ACGT" || compact == b"ALPHABET=ACGU" {
        Ok(())
    } else {
        Err(Error::at(
            path,
            number,
            "only the DNA/RNA alphabet 'ALPHABET= ACGT' or 'ALPHABET= ACGU' is supported",
        ))
    }
}

/// `line` up to a `#`, without the names in double quotes.
fn without_quotes_and_comment(line: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(line.len());
    let mut quoted = false;
    for &b in line {
        match b {
            b'"' => quoted = !quoted,
            b'#' if !quoted => break,
            _ if !quoted => out.push(b),
            _ => {}
        }
    }
    out
}

/// The core symbols of an alphabet definition must be those of DNA or RNA: the
/// matrix columns follow them in alphabetical order.
fn check_cores(cores: &mut [u8], path: &Path, number: usize) -> Result<()> {
    cores.sort_unstable();
    if *cores == *b"ACGT" || *cores == *b"ACGU" {
        Ok(())
    } else {
        Err(Error::at(
            path,
            number,
            "only an alphabet with the core symbols A, C, G and T (or U) is supported",
        ))
    }
}

fn parse_header(line: &[u8], path: &Path, number: usize) -> Result<Matrix> {
    let start = line
        .iter()
        .position(|&b| b == b':')
        .ok_or_else(|| Error::at(path, number, "expected 'letter-probability matrix:'"))?;
    // Accept "w= 8", "w=8", and "w = 8".
    let mut spaced = Vec::with_capacity(line.len());
    for &b in &line[start + 1..] {
        if b == b'=' {
            while spaced.last().is_some_and(|&c| text::is_space(c)) {
                spaced.pop();
            }
            spaced.push(b'=');
            spaced.push(b' ');
        } else {
            spaced.push(b);
        }
    }
    let mut width = None;
    let mut nsites = DEFAULT_NSITES;
    let mut words = text::tokens(&spaced);
    while let Some(key) = words.next() {
        if !matches!(key, b"alength=" | b"w=" | b"nsites=") {
            continue;
        }
        let value = words.next().ok_or_else(|| {
            Error::at(
                path,
                number,
                format!("'{}' without a value", text::show(key)),
            )
        })?;
        let bad = || {
            Error::at(
                path,
                number,
                format!(
                    "invalid value '{}' for '{}'",
                    text::show(value),
                    text::show(key)
                ),
            )
        };
        match key {
            b"alength=" => {
                if text::parse_u64(value) != Some(4) {
                    return Err(Error::at(path, number, "alength must be 4 for DNA motifs"));
                }
            }
            b"w=" => {
                let w = text::parse_u64(value).ok_or_else(bad)?;
                if w == 0 || w > MAX_WIDTH as u64 {
                    return Err(Error::at(
                        path,
                        number,
                        format!("w must be between 1 and {MAX_WIDTH}"),
                    ));
                }
                width = Some(w as usize);
            }
            _ => {
                let s = text::parse_f64(value)
                    .filter(|s| s.is_finite())
                    .ok_or_else(bad)?;
                // Only the integer part counts, as MEME reads it.
                if s >= 1.0 {
                    nsites = s.floor();
                }
            }
        }
    }
    Ok(Matrix {
        declared_width: width,
        nsites,
        rows: Vec::new(),
        line: number,
    })
}

/// A line made of exactly four numbers.
fn numeric_row(line: &[u8]) -> Option<[f64; 4]> {
    let mut words = text::tokens(line);
    let mut row = [0.0; 4];
    for value in &mut row {
        *value = text::parse_f64(words.next()?)?;
    }
    words.next().is_none().then_some(row)
}

fn check_row(row: [f64; 4], path: &Path, number: usize) -> Result<[f64; 4]> {
    if row.iter().any(|p| !p.is_finite() || *p < 0.0) {
        return Err(Error::at(
            path,
            number,
            "probabilities must be finite and non-negative",
        ));
    }
    let sum = row[0] + row[1] + row[2] + row[3];
    if sum <= 0.0 || !sum.is_finite() {
        return Err(Error::at(
            path,
            number,
            "probability row sums to zero or overflows",
        ));
    }
    Ok(row)
}

fn close_matrix(
    matrix: &mut Option<Matrix>,
    pending: &mut Option<Pending>,
    path: &Path,
) -> Result<()> {
    let Some(m) = matrix.take() else {
        return Ok(());
    };
    if let Some(width) = m.declared_width {
        if m.rows.len() != width {
            return Err(Error::at(
                path,
                m.line,
                format!("matrix has {} rows but w={width}", m.rows.len()),
            ));
        }
    }
    if m.rows.is_empty() {
        return Err(Error::at(path, m.line, "probability matrix has no rows"));
    }
    if let Some(p) = pending {
        p.matrix = Some((m.nsites, m.rows));
    }
    Ok(())
}

fn finish_motif(pending: Option<Pending>, motifs: &mut Vec<Motif>, path: &Path) -> Result<()> {
    let Some(p) = pending else {
        return Ok(());
    };
    let (nsites, rows) = p.matrix.ok_or_else(|| {
        Error::at(
            path,
            p.line,
            format!("motif '{}' has no letter-probability matrix", p.id),
        )
    })?;
    motifs.push(Motif {
        id: p.id,
        nsites,
        rows,
    });
    Ok(())
}

fn check_unique(motifs: &[Motif], path: &Path) -> Result<()> {
    let mut upper = HashSet::new();
    let mut stems = HashSet::new();
    for m in motifs {
        if !upper.insert(m.id.to_ascii_uppercase()) {
            return Err(Error::new(format!(
                "{}: duplicate motif identifier '{}' (case-insensitive)",
                path.display(),
                m.id
            )));
        }
        // Two motifs sharing an output file would make the result depend on timing.
        if !stems.insert(m.file_stem()) {
            return Err(Error::new(format!(
                "{}: motif '{}' maps to the same output file as another motif",
                path.display(),
                m.id
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_str(s: &str) -> Result<Vec<Motif>> {
        parse(s.as_bytes(), Path::new("test.meme"))
    }

    const HEAD: &str = "MEME version 4\n\nALPHABET= ACGT\n\n";

    #[test]
    fn parses_declared_and_undeclared_width() {
        let m = parse_str(&format!(
            "{HEAD}MOTIF a alt\nlog-odds matrix: alength= 4 w= 1 E= 0\n 1 2 3 4\n\n\
       letter-probability matrix: alength= 4 w=2 nsites=7 E= 0\n.25 .25 .25 .25\n1 0 0 0\nURL x\n\
       MOTIF +b\nletter-probability matrix: nsites= 0\n.1 .2 .3 .4\n\nMOTIF c\n\
       letter-probability matrix:\n0 0 1 0\n"
        ))
        .unwrap();
        assert_eq!(m.len(), 3);
        assert_eq!((m[0].width(), m[0].nsites), (2, 7.0));
        assert_eq!((m[1].width(), m[1].nsites), (1, 20.0));
        assert_eq!(m[1].file_stem(), "B");
        assert_eq!(m[1].id, "+b");
        assert_eq!(m[2].rows, vec![[0.0, 0.0, 1.0, 0.0]]);
        // A log-odds matrix may follow: its rows are not lost probability rows.
        let m = parse_str(&format!(
            "{HEAD}MOTIF a\nletter-probability matrix: alength= 4\n1 0 0 0\n\n\
       log-odds matrix: alength= 4 w= 1\n1 2 3 4\nMOTIF b\nletter-probability matrix:\n0 1 0 0\n"
        ))
        .unwrap();
        assert_eq!((m.len(), m[0].width()), (2, 1));
    }

    #[test]
    fn rejects_bad_input() {
        let row = ".25 .25 .25 .25\n";
        let hdr = "letter-probability matrix: alength= 4 w= 2\n";
        for body in [
            String::new(),
            "MOTIF a\n".to_string(),
            format!("MOTIF a\n{hdr}{row}"),
            format!("MOTIF a\n{hdr}{row}{row}{row}"),
            format!("MOTIF a\n{hdr}{row}0 0 0 0\n"),
            format!("MOTIF a\n{hdr}{row}-1 1 0 0\n"),
            format!("MOTIF a\n{hdr}{row}nan 1 0 0\n"),
            format!("MOTIF a\n{hdr}{row}x 1 0 0\n"),
            format!("MOTIF a/b\n{hdr}{row}{row}"),
            format!("MOTIF +\n{hdr}{row}{row}"),
            format!("MOTIF +++\n{hdr}{row}{row}"),
            format!("MOTIF a\n{hdr}{row}{row}MOTIF A\n{hdr}{row}{row}"),
            "MOTIF a\nletter-probability matrix: w= 0\n".to_string(),
            format!("MOTIF a\nletter-probability matrix: alength= 20 w= 1\n{row}"),
            format!("MOTIF a\nletter-probability matrix: alength = 20 w = 2\n{row}{row}{row}"),
            // Without w=, a blank line ends the matrix: more rows would be lost.
            format!("MOTIF a\nletter-probability matrix: alength= 4\n{row}\n{row}"),
            format!("MOTIF a\nletter-probability matrix: alength= 4\n{row}URL x\n{row}MOTIF b\n{hdr}{row}{row}"),
        ] {
            assert!(parse_str(&format!("{HEAD}{body}")).is_err(), "{body:?}");
        }
        assert!(parse_str(&format!("ALPHABET= ACDEFGHIKLMNPQRSTVWY\nMOTIF a\n{hdr}{row}{row}")).is_err());
        assert!(parse_str(&format!("ALPHABET= ACGU\nMOTIF a\n{hdr}{row}{row}")).is_ok());
        assert!(parse_str(&format!("MOTIF a\n{hdr}{row}{row}")).is_ok());
    }

    #[test]
    fn reads_an_alphabet_definition_of_dna_or_rna() {
        let motif = "MOTIF a\nletter-probability matrix: alength= 4 w= 1\n.1 .2 .3 .4\n";
        let dna = "ALPHABET \"DNA\" DNA-LIKE\nA \"Adenine\" CC0000 ~ T \"Thymine\" 008000\n\
                   C \"Cytosine\" 0000CC ~ G \"Guanine\" FFB300\nU = T # an alias\n\
                   N \"Any = base\" = ACGT\nEND ALPHABET\n";
        let m = parse_str(&format!("MEME version 5\n\n{dna}\n{motif}")).unwrap();
        assert_eq!(m[0].rows, vec![[0.1, 0.2, 0.3, 0.4]]);
        let rna = "ALPHABET \"Basic RNA\" RNA-LIKE\nA\nC\nG\nU\nN = ACGU\nEND ALPHABET\n";
        assert!(parse_str(&format!("{rna}{motif}")).is_ok());
        for bad in [
            // A fifth core symbol, a missing one, a block that never ends.
            "ALPHABET \"x\" DNA-LIKE\nA ~ T\nC ~ G\nm\nEND ALPHABET\n",
            "ALPHABET\nA ~ T\nC\nEND ALPHABET\n",
            "ALPHABET \"DNA\" DNA-LIKE\nA ~ T\nC ~ G\n",
            "ALPHABET \"p\" PROTEIN-LIKE\nA\nC\nD\nE\nEND ALPHABET\n",
        ] {
            assert!(parse_str(&format!("{bad}{motif}")).is_err(), "{bad:?}");
        }
    }
}
