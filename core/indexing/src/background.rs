//! 0-order background model.

use std::path::Path;

use crate::error::{Error, Result};
use crate::text;

const NOISE: f64 = 5e-7;

pub fn read(path: &Path, both_strands: bool) -> Result<[f64; 4]> {
    parse(&text::read_file(path)?, path, both_strands)
}

pub fn parse(data: &[u8], path: &Path, both_strands: bool) -> Result<[f64; 4]> {
    let mut seen: [Option<f64>; 4] = [None; 4];
    for (number, line) in text::lines(data) {
        let mut words = text::tokens(line);
        let Some(letters) = words.next() else {
            continue;
        };
        if letters.starts_with(b"#") || letters.len() != 1 {
            continue;
        }
        let index = match letters[0].to_ascii_uppercase() {
            b'A' => 0,
            b'C' => 1,
            b'G' => 2,
            b'T' | b'U' => 3,
            other => {
                return Err(Error::at(
                    path,
                    number,
                    format!("unexpected background letter '{}'", other as char),
                ));
            }
        };
        let value = words
            .next()
            .and_then(text::parse_f64)
            .filter(|f| f.is_finite() && *f >= 0.0)
            .ok_or_else(|| Error::at(path, number, "expected a non-negative frequency"))?;
        if words.next().is_some() {
            return Err(Error::at(
                path,
                number,
                "unexpected text after the frequency",
            ));
        }
        if seen[index].replace(value).is_some() {
            return Err(Error::at(path, number, "background letter listed twice"));
        }
    }
    let mut f = [0.0; 4];
    for (i, letter) in "ACGT".chars().enumerate() {
        f[i] = seen[i].ok_or_else(|| {
            Error::new(format!(
                "{}: background frequency for '{letter}' is missing",
                path.display()
            ))
        })?;
    }
    // The noise term would turn a table without any frequency into a uniform one.
    if f.iter().sum::<f64>() <= 0.0 {
        return Err(Error::new(format!(
            "{}: background frequencies are all zero",
            path.display()
        )));
    }
    let b = normalise(f, both_strands);
    if b.iter().any(|v| !v.is_finite() || *v <= 0.0) {
        return Err(Error::new(format!(
            "{}: background frequencies are out of range",
            path.display()
        )));
    }
    Ok(b)
}

fn normalise(mut f: [f64; 4], both_strands: bool) -> [f64; 4] {
    if both_strands {
        let at = (f[0] + f[3]) / 2.0;
        let cg = (f[1] + f[2]) / 2.0;
        f = [at, cg, cg, at];
    }
    let total = f[0] + f[1] + f[2] + f[3] + 4.0 * NOISE;
    let mut b = f.map(|v| (v + NOISE) / total);
    let sum = b[0] + b[1] + b[2] + b[3];
    if sum != 1.0 {
        b = b.map(|v| v / sum);
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_str(s: &str, both: bool) -> Result<[f64; 4]> {
        parse(s.as_bytes(), Path::new("bg"), both)
    }

    #[test]
    fn symmetrises_only_with_both_strands() {
        let text = "# order 0\n\nA 0.4\nC 0.1\nG 0.2\nT 0.3\nAA 0.5\n";
        let b = parse_str(text, true).unwrap();
        assert_eq!(b[0], b[3]);
        assert_eq!(b[1], b[2]);
        assert!((b.iter().sum::<f64>() - 1.0).abs() < 1e-15);
        let b = parse_str(text, false).unwrap();
        assert!(b[0] > b[3] && b[2] > b[1]);
        let rna = parse_str("A 0.4\nC 0.1\nG 0.2\nU 0.3\n", false).unwrap();
        assert_eq!(rna, b);
    }

    #[test]
    fn rejects_bad_input() {
        for text in [
            "A 1\nC 1\nG 1\n",
            "A 1\nC 1\nG 1\nT x\n",
            "A 1\nC 1\nG 1\nT -1\n",
            "A 1\nA 1\nC 1\nG 1\nT 1\n",
            "A 1\nC 1\nG 1\nT 1\nU 1\n",
            "A 1\nC 1\nG 1\nT\n",
            // No frequency at all would otherwise turn into a uniform background.
            "A 0\nC 0\nG 0\nT 0\n",
        ] {
            assert!(parse_str(text, true).is_err(), "{text:?}");
        }
    }
}
