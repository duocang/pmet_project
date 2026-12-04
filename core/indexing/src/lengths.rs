//! The promoter length table used for scoring.

use std::collections::HashMap;
use std::path::Path;

use crate::error::{Error, Result};
use crate::fasta::Record;
use crate::text;

const MAX_LENGTH: u64 = 1 << 48;

/// Listed lengths matched to the FASTA records, in record order.
#[derive(Debug)]
pub struct Matched {
    pub lengths: Vec<u64>,
    /// Records whose listed length differs from the sequence length.
    pub mismatches: usize,
}

pub fn read(path: &Path, records: &[Record]) -> Result<Matched> {
    parse(&text::read_file(path)?, path, records)
}

pub fn parse(data: &[u8], path: &Path, records: &[Record]) -> Result<Matched> {
    let mut table: HashMap<&[u8], u64> = HashMap::new();
    for (number, line) in text::lines(data) {
        let mut words = text::tokens(line);
        let Some(name) = words.next() else {
            continue;
        };
        let length = words
            .next()
            .and_then(text::parse_u64)
            .filter(|&l| l > 0 && l <= MAX_LENGTH)
            .ok_or_else(|| Error::at(path, number, "expected '<name> <positive length>'"))?;
        if words.next().is_some() {
            return Err(Error::at(path, number, "unexpected text after the length"));
        }
        if table.insert(name, length).is_some() {
            return Err(Error::at(
                path,
                number,
                format!("duplicate name '{}'", text::show(name)),
            ));
        }
    }
    let mut matched = Matched {
        lengths: Vec::with_capacity(records.len()),
        mismatches: 0,
    };
    for record in records {
        let length = *table.get(record.name.as_slice()).ok_or_else(|| {
            Error::new(format!(
                "{}: no length for sequence '{}'",
                path.display(),
                text::show(&record.name)
            ))
        })?;
        // Hits come from the whole sequence: a shorter listed length would
        // undercount the possible locations and inflate significance.
        if length < u64::from(record.len) {
            return Err(Error::new(format!(
                "{}: sequence '{}' is {} bp but listed as {length}",
                path.display(),
                text::show(&record.name),
                record.len
            )));
        }
        matched.mismatches += usize::from(length != u64::from(record.len));
        matched.lengths.push(length);
    }
    Ok(matched)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(name: &str, len: u32) -> Record {
        Record {
            name: name.into(),
            len,
            segments: 0..0,
        }
    }

    #[test]
    fn matches_records_and_counts_mismatches() {
        let records = [record("b", 5), record("a", 7)];
        let m = parse(b"a 7\n\nb\t9\nunused 1\n", Path::new("l"), &records).unwrap();
        assert_eq!((m.lengths, m.mismatches), (vec![9, 7], 1));
    }

    #[test]
    fn rejects_bad_input() {
        let records = [record("a", 5)];
        for data in [
            "b 5\n",
            "a\n",
            "a 0\n",
            "a -1\n",
            "a 1.5\n",
            "a 5\na 5\n",
            "a 5 6\n",
        ] {
            assert!(
                parse(data.as_bytes(), Path::new("l"), &records).is_err(),
                "{data:?}"
            );
        }
    }
}
