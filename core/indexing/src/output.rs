//! Writers for `fimohits/<ID>.txt|.bin` and `binomial_thresholds.txt`.

use std::io::Write;
use std::path::Path;

use pmet_common::format::{Header, Record, RECORD_LEN};

use crate::error::{Error, Result};

#[derive(Debug, Clone, Copy)]
pub struct Hit {
    /// 1-based, inclusive.
    pub start: u32,
    pub stop: u32,
    pub strand: u8,
    pub score: f64,
    pub pvalue: f64,
}

/// Appends `v` the way C prints it with `%.<digits>e`.
pub fn push_scientific(out: &mut Vec<u8>, v: f64, digits: usize) {
    if v.is_nan() {
        out.extend_from_slice(b"nan");
        return;
    }
    if v.is_infinite() {
        out.extend_from_slice(if v < 0.0 { b"-inf" } else { b"inf" });
        return;
    }
    let from = out.len();
    // Writing to a Vec cannot fail.
    let _ = write!(out, "{v:.digits$e}");
    let Some(e) = out[from..].iter().rposition(|&b| b == b'e') else {
        return;
    };
    let mut exponent = out.split_off(from + e + 1);
    let negative = exponent.first() == Some(&b'-');
    if negative {
        exponent.remove(0);
    }
    out.push(if negative { b'-' } else { b'+' });
    if exponent.len() < 2 {
        out.push(b'0');
    }
    out.extend_from_slice(&exponent);
}

/// Builds the contents of one hit file. Sequences are added in top-N order.
pub trait HitFile {
    fn add(&mut self, sequence: &[u8], hits: &[Hit]);
    /// Writes the file and leaves the builder empty for the next motif.
    fn finish(&mut self, motif: &str, path: &Path) -> Result<()>;
}

#[derive(Default)]
pub struct TextFile {
    motif: String,
    body: Vec<u8>,
}

impl TextFile {
    pub fn start(&mut self, motif: &str) {
        self.motif.clear();
        self.motif.push_str(motif);
        self.body.clear();
    }
}

impl HitFile for TextFile {
    fn add(&mut self, sequence: &[u8], hits: &[Hit]) {
        let out = &mut self.body;
        for hit in hits {
            out.extend_from_slice(self.motif.as_bytes());
            out.push(b'\t');
            out.extend_from_slice(sequence);
            let _ = write!(
                out,
                "\t{}\t{}\t{}\t",
                hit.start, hit.stop, hit.strand as char
            );
            push_scientific(out, hit.score, 10);
            out.push(b'\t');
            push_scientific(out, hit.pvalue, 10);
            out.push(b'\n');
        }
    }

    fn finish(&mut self, _motif: &str, path: &Path) -> Result<()> {
        write_file(path, &[&self.body])
    }
}

#[derive(Default)]
pub struct BinaryFile {
    names: Vec<u8>,
    records: Vec<u8>,
    too_large: bool,
    single_strand: bool,
}

impl BinaryFile {
    /// `single_strand`: the hits come from a scan of the forward strand only.
    pub fn start(&mut self, single_strand: bool) {
        self.names.clear();
        self.records.clear();
        self.too_large = false;
        self.single_strand = single_strand;
    }
}

impl HitFile for BinaryFile {
    fn add(&mut self, sequence: &[u8], hits: &[Hit]) {
        let Ok(offset) = u32::try_from(self.names.len()) else {
            self.too_large = true;
            return;
        };
        self.names.extend_from_slice(sequence);
        self.names.push(0);
        for hit in hits {
            let out = &mut self.records;
            let record = Record {
                name_offset: offset,
                start: hit.start,
                stop: hit.stop,
                strand: hit.strand,
                score: hit.score,
                pvalue: hit.pvalue,
            };
            out.extend_from_slice(&record.encode());
        }
    }

    fn finish(&mut self, motif: &str, path: &Path) -> Result<()> {
        let sizes = (
            u32::try_from(self.records.len() / RECORD_LEN),
            u32::try_from(self.names.len()),
            u32::try_from(motif.len()),
        );
        let (Ok(hits), Ok(pool), Ok(name_len), false) = (sizes.0, sizes.1, sizes.2, self.too_large)
        else {
            return Err(Error::new(format!(
                "'{}': too much data for the binary format",
                path.display()
            )));
        };
        let header = Header {
            hits,
            pool_len: pool,
            name_len,
            single_strand: self.single_strand,
        };
        write_file(
            path,
            &[
                &header.encode(),
                motif.as_bytes(),
                &self.names,
                &self.records,
            ],
        )
    }
}

/// Creates or truncates `path` and writes the concatenation of `parts`.
pub fn write_file(path: &Path, parts: &[&[u8]]) -> Result<()> {
    let mut file = std::fs::File::create(path).map_err(|e| Error::io("create", path, e))?;
    for part in parts {
        file.write_all(part)
            .map_err(|e| Error::io("write", path, e))?;
    }
    file.flush().map_err(|e| Error::io("write", path, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::{c_char, c_int};

    extern "C" {
        fn snprintf(buffer: *mut c_char, size: usize, format: *const c_char, ...) -> c_int;
    }

    fn c_scientific(v: f64, digits: c_int) -> Vec<u8> {
        let mut buffer = [0u8; 64];
        // SAFETY: the format takes an int and a double, both supplied, and
        // snprintf writes at most `buffer.len()` bytes including the NUL.
        let n = unsafe {
            snprintf(
                buffer.as_mut_ptr().cast(),
                buffer.len(),
                c"%.*e".as_ptr(),
                digits,
                v,
            )
        };
        buffer[..n as usize].to_vec()
    }

    #[test]
    fn scientific_notation_matches_c() {
        let mut values = vec![
            0.0,
            -0.0,
            1.0,
            -15.68627451,
            8.537387003e-6,
            1e100,
            1e-300,
            5e-324,
            f64::MAX,
            f64::INFINITY,
            9.9999999999999999,
            1.00000000005,
            0.5,
            2.5,
        ];
        let mut x = 99u64;
        for _ in 0..20_000 {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let v = f64::from_bits(x);
            if v.is_finite() {
                values.push(v);
            }
            // Short binary fractions hit exact ties.
            values.push((x % 100_000) as f64 / 64.0);
        }
        for v in values {
            for digits in [1usize, 10, 15] {
                let mut got = Vec::new();
                push_scientific(&mut got, v, digits);
                assert_eq!(
                    got,
                    c_scientific(v, digits as c_int),
                    "{v:e} digits {digits}"
                );
            }
        }
    }

    #[test]
    fn binary_layout() {
        let path = std::env::temp_dir().join(format!("pmet_index_layout_{}", std::process::id()));
        let mut file = BinaryFile::default();
        file.start(false);
        let hit = Hit {
            start: 2,
            stop: 9,
            strand: b'-',
            score: 1.5,
            pvalue: 0.25,
        };
        file.add(b"gene", &[hit, hit]);
        file.finish("mot", &path).unwrap();
        let data = std::fs::read(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert_eq!(data.len(), 24 + 3 + 5 + 2 * 32);
        assert_eq!(&data[..8], pmet_common::format::MAGIC);
        assert_eq!(
            data[8..24],
            [2, 0, 0, 0, 5, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0]
        );
        assert_eq!(&data[24..32], b"motgene\0");
        assert_eq!(
            data[32..48],
            [0, 0, 0, 0, 2, 0, 0, 0, 9, 0, 0, 0, b'-', 0, 0, 0]
        );
        assert_eq!(data[48..56], 1.5f64.to_le_bytes());
    }
}
