//! Byte-oriented helpers for the whitespace separated input files.

use std::fs;
use std::path::Path;

use crate::Result;

pub fn read_file(path: &Path) -> Result<Vec<u8>> {
    fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))
}

/// Rejects data that cannot be a text file.
pub fn check_text(data: &[u8]) -> Result<()> {
    match data.iter().position(|&b| b == 0) {
        None => Ok(()),
        Some(at) => {
            let line = 1 + data[..at].iter().filter(|&&b| b == b'\n').count();
            Err(format!("line {line}: NUL byte in a text file"))
        }
    }
}

fn is_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// The whitespace separated fields of one line.
pub fn fields(line: &[u8]) -> impl Iterator<Item = &[u8]> {
    line.split(|&b| is_space(b)).filter(|f| !f.is_empty())
}

/// Lines that contain at least one field, with their 1-based line numbers.
pub fn records(data: &[u8]) -> impl Iterator<Item = (usize, &[u8])> {
    data.split(|&b| b == b'\n')
        .enumerate()
        .filter(|(_, line)| !line.iter().all(|&b| is_space(b)))
        .map(|(i, line)| (i + 1, line))
}

pub fn parse<T: std::str::FromStr>(field: &[u8]) -> Option<T> {
    std::str::from_utf8(field).ok()?.parse().ok()
}

pub fn show(bytes: &[u8]) -> std::borrow::Cow<'_, str> {
    String::from_utf8_lossy(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_blank_lines_and_keeps_numbers() {
        let got: Vec<_> = records(b"a b\r\n\n \t\nc\n").map(|(n, _)| n).collect();
        assert_eq!(got, [1, 4]);
        let f: Vec<_> = fields(b" x \t y\r").collect();
        assert_eq!(f, [&b"x"[..], b"y"]);
        assert_eq!(parse::<f64>(b"1.5e-3"), Some(0.0015));
        assert_eq!(parse::<u32>(b"-1"), None);
        assert!(check_text(b"a b\n").is_ok());
        assert_eq!(
            check_text(b"a\nb\0").unwrap_err(),
            "line 2: NUL byte in a text file"
        );
    }
}
