//! FASTA reader that keeps only what scanning needs: 2-bit base codes of the
//! unambiguous stretches of every record.

use std::collections::HashSet;
use std::ops::Range;
use std::path::Path;

use crate::error::{Error, Result};
use crate::text;

const AMBIGUOUS: u8 = 4;
const MAX_RECORD: u64 = i32::MAX as u64;

const CODES: [u8; 256] = {
    let mut table = [AMBIGUOUS; 256];
    let mut i = 0;
    while i < 4 {
        table[b"ACGT"[i] as usize] = i as u8;
        table[b"acgt"[i] as usize] = i as u8;
        i += 1;
    }
    // RNA sequences.
    table[b'U' as usize] = 3;
    table[b'u' as usize] = 3;
    table
};

/// A maximal run of unambiguous bases.
#[derive(Debug, PartialEq)]
pub struct Segment {
    /// 0-based position within its record.
    pub start: u32,
    pub len: u32,
    /// Position within `Sequences::codes`.
    pub offset: usize,
}

#[derive(Debug)]
pub struct Record {
    pub name: Vec<u8>,
    pub len: u32,
    pub segments: Range<usize>,
}

#[derive(Debug, Default)]
pub struct Sequences {
    pub records: Vec<Record>,
    pub segments: Vec<Segment>,
    /// All segments back to back, one code (0..4) per base.
    pub codes: Vec<u8>,
    /// Records skipped because an earlier record has the same name.
    pub duplicates: usize,
}

impl Sequences {
    /// Start positions of a `width` wide window on one strand of `record`
    /// that a scan can score: those of a sequence of the `listed` length,
    /// less the windows of the record that hold an ambiguous base.
    pub fn positions(&self, record: &Record, listed: u64, width: u64) -> u64 {
        let windows = |len: u64| (len + 1).saturating_sub(width);
        let scanned: u64 = self.segments[record.segments.clone()]
            .iter()
            .map(|s| windows(u64::from(s.len)))
            .sum();
        let lost = windows(u64::from(record.len)) - scanned;
        windows(listed).saturating_sub(lost)
    }

    /// The table of `segments.txt`: a line for every record with an ambiguous
    /// base and something to scan, as `name`, its length and the lengths of
    /// its unambiguous stretches.
    pub fn segment_table(&self) -> Vec<u8> {
        let mut out = Vec::new();
        for record in &self.records {
            let segments = &self.segments[record.segments.clone()];
            let whole = segments.len() == 1 && segments[0].len == record.len;
            if whole || segments.is_empty() {
                continue;
            }
            out.extend_from_slice(&record.name);
            out.extend_from_slice(format!("\t{}\t", record.len).as_bytes());
            for (i, segment) in segments.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                out.extend_from_slice(segment.len.to_string().as_bytes());
            }
            out.push(b'\n');
        }
        out
    }
}

pub fn read(path: &Path) -> Result<Sequences> {
    parse(&text::read_file(path)?, path)
}

pub fn parse(data: &[u8], path: &Path) -> Result<Sequences> {
    let mut out = Sequences::default();
    out.codes.reserve(data.len());
    let mut names: HashSet<&[u8]> = HashSet::new();
    let mut position: u64 = 0;
    let mut in_segment = false;
    // Set while reading a record whose name has been seen before.
    let mut skipping = false;

    for (number, line) in text::lines(data) {
        if let Some(header) = line.strip_prefix(b">") {
            finish_record(&mut out, position);
            let end = header
                .iter()
                .position(|&b| text::is_space(b))
                .unwrap_or(header.len());
            let name = &header[..end];
            if name.is_empty() {
                return Err(Error::at(path, number, "record without a name"));
            }
            if name.contains(&0) {
                return Err(Error::at(path, number, "record name contains a NUL byte"));
            }
            // Only the first record of a name is used.
            skipping = !names.insert(name);
            if skipping {
                out.duplicates += 1;
                continue;
            }
            out.records.push(Record {
                name: name.to_vec(),
                len: 0,
                segments: out.segments.len()..out.segments.len(),
            });
            position = 0;
            in_segment = false;
            continue;
        }
        if skipping {
            continue;
        }
        for &byte in line {
            if text::is_space(byte) {
                continue;
            }
            if out.records.is_empty() {
                return Err(Error::at(
                    path,
                    number,
                    "sequence data before the first '>' line",
                ));
            }
            if position >= MAX_RECORD {
                return Err(Error::at(path, number, "record is too long"));
            }
            let code = CODES[usize::from(byte)];
            if code == AMBIGUOUS {
                in_segment = false;
            } else {
                if !in_segment {
                    out.segments.push(Segment {
                        start: position as u32,
                        len: 0,
                        offset: out.codes.len(),
                    });
                    in_segment = true;
                }
                if let Some(segment) = out.segments.last_mut() {
                    segment.len += 1;
                }
                out.codes.push(code);
            }
            position += 1;
        }
    }
    finish_record(&mut out, position);
    if out.records.is_empty() {
        return Err(Error::new(format!(
            "{}: no sequences found",
            path.display()
        )));
    }
    Ok(out)
}

fn finish_record(out: &mut Sequences, len: u64) {
    let end = out.segments.len();
    if let Some(record) = out.records.last_mut() {
        record.len = len as u32;
        record.segments.end = end;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_at_ambiguous_bases() {
        let s = parse(b">a x\r\nacG T\r\nNNAC\r\n>b\n>c\nryGG\n", Path::new("fa")).unwrap();
        assert_eq!(s.records.len(), 3);
        assert_eq!(s.records[0].name, b"a");
        assert_eq!((s.records[0].len, s.records[0].segments.clone()), (8, 0..2));
        assert_eq!((s.records[1].len, s.records[1].segments.clone()), (0, 2..2));
        assert_eq!(
            s.segments[1],
            Segment {
                start: 6,
                len: 2,
                offset: 4
            }
        );
        assert_eq!(
            s.segments[2],
            Segment {
                start: 2,
                len: 2,
                offset: 6
            }
        );
        assert_eq!(s.codes, [0, 1, 2, 3, 0, 1, 2, 2]);
    }

    #[test]
    fn keeps_only_the_first_record_of_a_name() {
        let data = b">a\nAC\nG\n>b\nNT\n>a other\nTTTT\nNNAC\n>a\n>c\nA\n>b\nGGG\n";
        let s = parse(data, Path::new("fa")).unwrap();
        let first_only = parse(b">a\nAC\nG\n>b\nNT\n>c\nA\n", Path::new("fa")).unwrap();
        assert_eq!((s.duplicates, first_only.duplicates), (3, 0));
        assert_eq!(s.codes, first_only.codes);
        assert_eq!(s.segments, first_only.segments);
        let view = |s: &Sequences| -> Vec<_> {
            s.records
                .iter()
                .map(|r| (r.name.clone(), r.len, r.segments.clone()))
                .collect()
        };
        assert_eq!(view(&s), view(&first_only));
    }

    #[test]
    fn rejects_bad_input() {
        for data in [&b""[..], b"ACGT\n", b">\nA\n", b"> a\nA\n"] {
            assert!(parse(data, Path::new("fa")).is_err());
        }
    }
}
