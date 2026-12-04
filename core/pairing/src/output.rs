//! Multiple testing correction and the result file (spec section 5).

use std::fs::{self, File};
use std::io::{BufWriter, ErrorKind, Write};
use std::path::{Path, PathBuf};

use crate::engine::Results;
use crate::hits::Motif;
use crate::inputs::{Clusters, Universe};
use crate::{parallel, Result};

pub const RESULT_NAME: &str = "temp_results.txt";
const HEADER: &str = "Cluster\tMotif 1\tMotif 2\tNumber of genes in cluster with both motifs\t\
Total number of genes with both motifs\tNumber of genes in cluster\tRaw p-value\t\
Adjusted p-value (BH)\tAdjusted p-value (Bonf)\tAdjusted p-value (Global Bonf)\tGenes\n";
const ROWS_PER_CHUNK: usize = 2048;

/// Benjamini-Hochberg over all p-values of one cluster; they must not exceed 1.
pub fn benjamini_hochberg(pvalues: &[f64]) -> Vec<f64> {
    let tests = pvalues.len();
    let mut order: Vec<(f64, usize)> = pvalues
        .iter()
        .copied()
        .zip(0..)
        .filter(|&(p, _)| p < 1.0)
        .collect();
    order.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
    // The p-values equal to 1 come first in descending order and all stay 1,
    // so they need no sorting.
    let ones = tests - order.len();
    let mut adjusted = vec![1.0; tests];
    let mut running = if ones > 0 { 1.0 } else { f64::INFINITY };
    for (&(p, index), rank) in order.iter().zip(ones..) {
        running = f64::min(p * (tests as f64 / (tests - rank) as f64), running);
        adjusted[index] = running;
    }
    adjusted
}

/// Appends `v` formatted like C's `%.10e`.
fn push_scientific(out: &mut Vec<u8>, v: f64) {
    if v == 1.0 {
        out.extend_from_slice(b"1.0000000000e+00");
        return;
    }
    let from = out.len();
    // Writing to a Vec cannot fail.
    let _ = write!(out, "{v:.10e}");
    // Rust writes the exponent as "e-5"; C writes "e-05".
    let Some(e) = out[from..].iter().rposition(|&b| b == b'e') else {
        return;
    };
    let mut at = from + e + 1;
    if out.get(at) == Some(&b'-') {
        at += 1;
    } else {
        out.insert(at, b'+');
        at += 1;
    }
    if out.len() - at < 2 {
        out.insert(at, b'0');
    }
}

/// Removes the result of an earlier run, so that a failing run leaves none.
pub fn remove_previous(dir: &Path) -> Result<()> {
    let target = dir.join(RESULT_NAME);
    match fs::remove_file(&target) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("cannot remove {}: {e}", target.display()))
        }
        _ => Ok(()),
    }
}

/// A result file that appears under its final name only when committed.
pub struct PendingFile {
    temporary: PathBuf,
    target: PathBuf,
    writer: BufWriter<File>,
    committed: bool,
}

impl PendingFile {
    pub fn create(dir: &Path) -> Result<Self> {
        let target = dir.join(RESULT_NAME);
        let temporary = dir.join(format!(".{RESULT_NAME}.{}.tmp", std::process::id()));
        let file = File::options()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| format!("cannot create {}: {e}", temporary.display()))?;
        Ok(PendingFile {
            temporary,
            target,
            writer: BufWriter::with_capacity(1 << 20, file),
            committed: false,
        })
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.writer
            .write_all(bytes)
            .map_err(|e| format!("cannot write {}: {e}", self.temporary.display()))
    }

    pub fn commit(mut self) -> Result<()> {
        self.writer
            .flush()
            .map_err(|e| format!("cannot write {}: {e}", self.temporary.display()))?;
        fs::rename(&self.temporary, &self.target)
            .map_err(|e| format!("cannot create {}: {e}", self.target.display()))?;
        self.committed = true;
        Ok(())
    }
}

impl Drop for PendingFile {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_file(&self.temporary);
        }
    }
}

/// Motif pairs `(i, j)`, `i < j`, ordered by the two motif names.
fn pairs_by_name(motifs: &[Motif]) -> Vec<(u32, u32)> {
    let mut order: Vec<u32> = (0..motifs.len() as u32).collect();
    order.sort_unstable_by_key(|&m| &motifs[m as usize].name);
    let count = motifs.len() * motifs.len().saturating_sub(1) / 2;
    let mut pairs = Vec::with_capacity(count);
    for &i in &order {
        pairs.extend(order.iter().filter(|&&j| i < j).map(|&j| (i, j)));
    }
    pairs
}

pub fn write(
    file: &mut PendingFile,
    threads: usize,
    universe: &Universe,
    clusters: &Clusters,
    motifs: &[Motif],
    results: &Results,
) -> Result<()> {
    file.write(HEADER.as_bytes())?;
    let pairs = pairs_by_name(motifs);
    let tests = pairs.len();
    for (c, (cluster_name, cluster)) in clusters.names.iter().zip(&clusters.genes).enumerate() {
        let pvalues: Vec<f64> = pairs
            .iter()
            .map(|&(i, j)| results.row(i as usize, j as usize, c).pvalue)
            .collect();
        let adjusted = benjamini_hochberg(&pvalues);
        let size = cluster.len();
        let all_tests = (clusters.len() * tests) as f64;
        let format_chunk = |chunk: usize| {
            let first = chunk * ROWS_PER_CHUNK;
            let last = (first + ROWS_PER_CHUNK).min(tests);
            let mut out = Vec::with_capacity((last - first) * 192);
            for (&(i, j), &bh) in pairs[first..last].iter().zip(&adjusted[first..last]) {
                let (i, j) = (i as usize, j as usize);
                let row = results.row(i, j, c);
                for name in [cluster_name, &motifs[i].name, &motifs[j].name] {
                    out.extend_from_slice(name);
                    out.push(b'\t');
                }
                let _ = write!(out, "{}\t{}\t{size}\t", row.genes.len(), row.shared);
                let p = row.pvalue;
                for value in [
                    p,
                    bh,
                    f64::min(p * tests as f64, 1.0),
                    f64::min(p * all_tests, 1.0),
                ] {
                    push_scientific(&mut out, value);
                    out.push(b'\t');
                }
                row.genes.for_each(|local| {
                    out.extend_from_slice(&universe.names[cluster[local] as usize]);
                    out.push(b';');
                });
                out.push(b'\n');
            }
            out
        };
        parallel::ordered(
            threads,
            tests.div_ceil(ROWS_PER_CHUNK),
            format_chunk,
            |bytes| file.write(&bytes),
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scientific(v: f64) -> String {
        let mut out = b"x".to_vec();
        push_scientific(&mut out, v);
        String::from_utf8(out[1..].to_vec()).unwrap()
    }

    #[test]
    fn formats_like_printf() {
        extern "C" {
            fn snprintf(buffer: *mut u8, size: usize, format: *const u8, ...) -> i32;
        }
        let printf = |v: f64| {
            let mut buffer = [0u8; 64];
            // SAFETY: the buffer length is passed and the format takes one double.
            let n = unsafe { snprintf(buffer.as_mut_ptr(), 64, c"%.10e".as_ptr().cast(), v) };
            String::from_utf8(buffer[..n as usize].to_vec()).unwrap()
        };
        let mut values = vec![
            0.0,
            1.0,
            0.5,
            9.99999999999e-5,
            1e-100,
            1e-310,
            5e-324,
            123.0,
        ];
        // Dyadic rationals include exact ties at the eleventh digit.
        for shift in 1..60 {
            values.extend((1..200).step_by(2).map(|k| f64::from(k) / 2f64.powi(shift)));
        }
        for v in values {
            assert_eq!(scientific(v), printf(v), "{v:e}");
        }
    }

    #[test]
    fn bh_matches_the_plain_procedure() {
        let p = [0.04_f64, 1.0, 0.001, 0.04, 0.9, 1.0, 0.0, 0.2];
        let mut order: Vec<usize> = (0..p.len()).collect();
        order.sort_by(|&a, &b| p[b].total_cmp(&p[a]));
        let mut expected = vec![0.0; p.len()];
        let mut running = f64::INFINITY;
        for (r, &i) in order.iter().enumerate() {
            running = running.min(p[i] * (p.len() as f64 / (p.len() - r) as f64));
            expected[i] = running;
        }
        assert_eq!(benjamini_hochberg(&p), expected);
        assert_eq!(benjamini_hochberg(&[0.5]), [0.5]);
        assert!(benjamini_hochberg(&[]).is_empty());
    }

    #[test]
    fn uncommitted_file_leaves_nothing() {
        let dir = std::env::temp_dir().join(format!("pmet-pairing-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mut f = PendingFile::create(&dir).unwrap();
        f.write(b"partial").unwrap();
        drop(f);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        let mut f = PendingFile::create(&dir).unwrap();
        f.write(b"done").unwrap();
        f.commit().unwrap();
        assert_eq!(fs::read(dir.join(RESULT_NAME)).unwrap(), b"done");
        remove_previous(&dir).unwrap();
        remove_previous(&dir).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(&dir).unwrap();
    }
}
