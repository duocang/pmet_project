//! Both-strand motif scanning with per-block lookup tables.
//!
//! The sequences are encoded once as the code of the `BLOCK`-mer starting at
//! every base. A motif is cut into blocks of that many columns, each with a
//! table from `BLOCK`-mer code to partial score, so a window costs
//! `ceil(width / BLOCK)` lookups. A table entry holds the forward score in its
//! low and the reverse score in its high 32 bits; adding entries adds both
//! lanes at once (a lane never exceeds `width * 1000`, so nothing carries).

use crate::fasta::{Record, Sequences};
use crate::pssm::{Model, NEVER};

/// Bases covered by one table.
pub const BLOCK: usize = 6;
const ENTRIES: usize = 1 << (2 * BLOCK);
/// Windows tested before looking for hits among them.
const CHUNK: usize = 64;

type Table = [u64; ENTRIES];

/// Code of the `BLOCK`-mer starting at every position of `codes`, first base in
/// the lowest bits. Positions past the end read as A; no window that is scanned
/// depends on them.
pub fn kmer_codes(codes: &[u8]) -> Vec<u16> {
    const _: () = assert!(2 * BLOCK <= 16);
    let mut kmers = vec![0u16; codes.len()];
    let mut rolling = 0usize;
    for (kmer, &code) in kmers.iter_mut().zip(codes).rev() {
        rolling = ((rolling << 2) | usize::from(code)) & (ENTRIES - 1);
        *kmer = rolling as u16;
    }
    kmers
}

/// Scanning tables of one motif.
#[derive(Default)]
pub struct Scanner {
    tables: Vec<Table>,
    /// Added to a packed sum, sets bit 31 of every lane that reaches the
    /// cutoff; the reverse lane never does with `--norc`.
    bias: u64,
}

const LANE_TOP: u64 = 0x8000_0000_8000_0000;

impl Scanner {
    pub fn build(&mut self, model: &Model, both_strands: bool) {
        let pairs: Vec<[u64; 4]> = model
            .forward
            .iter()
            .zip(&model.reverse)
            .map(|(f, r)| {
                std::array::from_fn(|a| {
                    let high = if both_strands { u64::from(r[a]) } else { 0 };
                    u64::from(f[a]) | (high << 32)
                })
            })
            .collect();
        self.tables
            .resize(pairs.len().div_ceil(BLOCK), [0; ENTRIES]);
        for (table, columns) in self.tables.iter_mut().zip(pairs.chunks(BLOCK)) {
            fill(table, columns);
        }
        let top = 1u32 << 31;
        let cut = model.cutoff.min(model.max_sum() + 1);
        let reverse_bias = if both_strands { top - cut } else { 0 };
        self.bias = u64::from(top - cut) | (u64::from(reverse_bias) << 32);
    }

    /// Appends the key of every hit in `record` to `keys`.
    pub fn scan(
        &self,
        model: &Model,
        sequences: &Sequences,
        kmers: &[u16],
        record: &Record,
        keys: &mut Vec<u64>,
    ) {
        for segment in &sequences.segments[record.segments.clone()] {
            let len = segment.len as usize;
            if len < model.width {
                continue;
            }
            let windows = len - model.width + 1;
            let codes = &kmers[segment.offset..segment.offset + len];
            let mut emit = |window: usize, sum: u64| {
                let position = segment.start + window as u32;
                let flags = sum + self.bias;
                for strand in 0..2 {
                    if flags & (0x8000_0000 << (32 * strand)) != 0 {
                        let rank = model.rank((sum >> (32 * strand)) as u32);
                        if rank != NEVER {
                            keys.push(hit_key(rank, position, strand as u32));
                        }
                    }
                }
            };
            match self.tables.len() {
                1 => self.walk::<1>(codes, windows, &mut emit),
                2 => self.walk::<2>(codes, windows, &mut emit),
                3 => self.walk::<3>(codes, windows, &mut emit),
                4 => self.walk::<4>(codes, windows, &mut emit),
                5 => self.walk::<5>(codes, windows, &mut emit),
                _ => self.walk_range(codes, 0..windows, &mut emit),
            }
        }
    }

    /// Packed sums of the window starting at `codes[0]`.
    pub fn window_sum(&self, codes: &[u16]) -> [u32; 2] {
        let sum = self
            .tables
            .iter()
            .enumerate()
            .map(|(j, t)| t[usize::from(codes[j * BLOCK]) & (ENTRIES - 1)])
            .sum::<u64>();
        [sum as u32, (sum >> 32) as u32]
    }

    /// Chunked scan for a number of blocks known at compile time. `codes` covers
    /// one segment, and block `j` of window `w` reads `codes[w + j * BLOCK]`,
    /// which stays inside the segment for every window of a motif with `N` blocks.
    fn walk<const N: usize>(
        &self,
        codes: &[u16],
        windows: usize,
        emit: &mut impl FnMut(usize, u64),
    ) {
        let Ok(tables) = <&[Table; N]>::try_from(self.tables.as_slice()) else {
            return;
        };
        let columns: [&[u16]; N] = std::array::from_fn(|j| &codes[j * BLOCK..][..windows]);
        let mut sums = [0u64; CHUNK];
        let mut base = 0;
        while base + CHUNK <= windows {
            let part: [&[u16; CHUNK]; N] = std::array::from_fn(|j| chunk_at(columns[j], base));
            let mut found = 0u64;
            for i in 0..CHUNK {
                let mut sum = 0u64;
                for j in 0..N {
                    sum += tables[j][usize::from(part[j][i]) & (ENTRIES - 1)];
                }
                sums[i] = sum;
                found |= u64::from((sum + self.bias) & LANE_TOP != 0) << i;
            }
            while found != 0 {
                let i = found.trailing_zeros() as usize;
                emit(base + i, sums[i]);
                found &= found - 1;
            }
            base += CHUNK;
        }
        self.walk_range(codes, base..windows, emit);
    }

    /// One window at a time, for any number of blocks.
    fn walk_range(
        &self,
        codes: &[u16],
        windows: std::ops::Range<usize>,
        emit: &mut impl FnMut(usize, u64),
    ) {
        for window in windows {
            let mut sum = 0u64;
            for (j, table) in self.tables.iter().enumerate() {
                sum += table[usize::from(codes[window + j * BLOCK]) & (ENTRIES - 1)];
            }
            if (sum + self.bias) & LANE_TOP != 0 {
                emit(window, sum);
            }
        }
    }
}

fn chunk_at(column: &[u16], base: usize) -> &[u16; CHUNK] {
    // The slice has exactly `CHUNK` elements, so the fallback is never taken.
    column[base..base + CHUNK].try_into().unwrap_or(&[0; CHUNK])
}

fn fill(table: &mut Table, columns: &[[u64; 4]]) {
    table[0] = 0;
    let mut size = 1;
    for i in 0..BLOCK {
        let column = columns.get(i).copied().unwrap_or([0; 4]);
        // Highest letter first, so the entries being extended are still intact.
        for a in (0..4).rev() {
            for x in 0..size {
                table[a * size + x] = table[x] + column[a];
            }
        }
        size *= 4;
    }
}

/// Sort key of a hit: ascending order is (p-value, start, '+' before '-').
#[inline]
pub fn hit_key(rank: u32, position: u32, strand: u32) -> u64 {
    (u64::from(rank) << 33) | (u64::from(position) << 1) | u64::from(strand)
}

pub fn key_rank(key: u64) -> u32 {
    (key >> 33) as u32
}

/// 0-based start position.
pub fn key_position(key: u64) -> u32 {
    (key >> 1) as u32
}

/// 0 for '+', 1 for '-'.
pub fn key_strand(key: u64) -> usize {
    (key & 1) as usize
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meme::Motif;
    use std::path::Path;

    /// Deterministic pseudo-random numbers.
    fn random(state: &mut u64) -> u64 {
        *state ^= *state << 13;
        *state ^= *state >> 7;
        *state ^= *state << 17;
        *state
    }

    #[test]
    fn matches_direct_summation_for_many_widths_and_lengths() {
        let mut state = 0x1234_5678_9abc_def1;
        let bg = [0.3, 0.2, 0.2, 0.3];
        let mut fasta = String::new();
        for (i, len) in [1, 5, 6, 7, 13, 63, 64, 65, 70, 129, 500]
            .iter()
            .enumerate()
        {
            fasta.push_str(&format!(">s{i}\n"));
            for _ in 0..*len {
                let r = random(&mut state);
                fasta.push(if r % 97 == 0 {
                    'N'
                } else {
                    b"ACGT"[(r >> 8) as usize % 4] as char
                });
            }
            fasta.push('\n');
        }
        let sequences = crate::fasta::parse(fasta.as_bytes(), Path::new("fa")).unwrap();
        let kmers = kmer_codes(&sequences.codes);
        let mut model = Model::default();
        let mut scanner = Scanner::default();
        for width in (1..=40).chain([64]) {
            let rows = (0..width)
                .map(|_| std::array::from_fn(|_| (random(&mut state) % 100 + 1) as f64 / 100.0))
                .collect();
            let motif = Motif {
                id: "m".into(),
                nsites: 20.0,
                rows,
            };
            for both in [true, false] {
                for threshold in [0.2, 1.0] {
                    model.build(&motif, &bg, 0.1, threshold).unwrap();
                    scanner.build(&model, both);
                    for record in &sequences.records {
                        let mut got = Vec::new();
                        scanner.scan(&model, &sequences, &kmers, record, &mut got);
                        let mut expected = Vec::new();
                        for segment in &sequences.segments[record.segments.clone()] {
                            let codes = &sequences.codes
                                [segment.offset..segment.offset + segment.len as usize];
                            for (p, window) in codes.windows(width).enumerate() {
                                for (strand, matrix) in
                                    [&model.forward, &model.reverse].iter().enumerate()
                                {
                                    if strand == 1 && !both {
                                        continue;
                                    }
                                    let sum: u32 = window
                                        .iter()
                                        .zip(matrix.iter())
                                        .map(|(&c, r)| r[c as usize])
                                        .sum();
                                    if sum >= model.cutoff && model.rank(sum) != NEVER {
                                        let position = segment.start + p as u32;
                                        expected.push(hit_key(
                                            model.rank(sum),
                                            position,
                                            strand as u32,
                                        ));
                                        let at = &kmers[segment.offset + p..];
                                        assert_eq!(scanner.window_sum(at)[strand], sum);
                                    }
                                }
                            }
                        }
                        assert_eq!(
                            got, expected,
                            "width {width}, both {both}, threshold {threshold}"
                        );
                    }
                }
            }
        }
    }
}
