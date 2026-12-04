//! Which hits of two motifs conflict (spec section 3.1).
//!
//! For a fixed motif pair the verdict on two hits depends only on the offset of
//! their starts and on their strands, so it is tabulated once per pair.

use crate::hits::MINUS_STRAND;

#[inline]
fn coordinate(position: u32) -> u32 {
    position & !MINUS_STRAND
}

/// Information content of the PWM columns covering the genomically low (`low`)
/// or high end of a hit over `overlap` bases.
fn side_ic(prefix: &[f64], overlap: usize, minus: bool, low: bool) -> f64 {
    let width = prefix.len() - 1;
    if low != minus {
        prefix[overlap]
    } else {
        prefix[width] - prefix[width - overlap]
    }
}

/// Verdict for a hit of motif 2 starting `offset` bases after one of motif 1.
fn conflicts(
    prefix1: &[f64],
    prefix2: &[f64],
    offset: i64,
    minus1: bool,
    minus2: bool,
    threshold: f64,
) -> bool {
    let w1 = prefix1.len() as i64 - 1;
    let w2 = prefix2.len() as i64 - 1;
    if offset >= w1 || offset <= -w2 {
        return false;
    }
    let contained = (offset >= 0 && offset + w2 <= w1) || (offset <= 0 && offset + w2 >= w1);
    if contained {
        return true;
    }
    // The later starting hit overlaps with its low end, the other with its high end.
    let second_is_later = offset > 0;
    let overlap = if second_is_later {
        w1 - offset
    } else {
        w2 + offset
    } as usize;
    let ic1 = side_ic(prefix1, overlap, minus1, !second_is_later);
    let ic2 = side_ic(prefix2, overlap, minus2, second_is_later);
    ic1.min(ic2) > threshold
}

#[derive(Default)]
pub struct ConflictTable {
    /// Number of offsets at which two hits share a coordinate: `w1 + w2 - 1`.
    span: u32,
    /// Added to `start2 - start1` to get a table index.
    shift: u32,
    /// Four strand combinations of `span + 1` entries; the last one is zero and
    /// stands for every non-overlapping offset.
    table: Vec<u8>,
}

impl ConflictTable {
    pub fn build(&mut self, prefix1: &[f64], prefix2: &[f64], threshold: f64) {
        let w1 = prefix1.len() as u32 - 1;
        let w2 = prefix2.len() as u32 - 1;
        self.span = w1 + w2 - 1;
        self.shift = w2 - 1;
        self.table.clear();
        for combo in 0..4 {
            for index in 0..self.span {
                let offset = i64::from(index) - i64::from(self.shift);
                self.table.push(u8::from(conflicts(
                    prefix1,
                    prefix2,
                    offset,
                    combo & 2 != 0,
                    combo & 1 != 0,
                    threshold,
                )));
            }
            self.table.push(0);
        }
    }

    #[inline]
    fn lookup(&self, position1: u32, position2: u32) -> bool {
        // Non-overlapping offsets wrap or land at or beyond `span`.
        let index = coordinate(position2)
            .wrapping_sub(coordinate(position1))
            .wrapping_add(self.shift)
            .min(self.span);
        let combo = (position1 >> 31) * 2 + (position2 >> 31);
        self.table[(combo * (self.span + 1) + index) as usize] != 0
    }

    /// Bit masks of the dropped hits, for at most 64 hits per side.
    #[inline]
    pub fn dropped(&self, hits1: &[u32], hits2: &[u32]) -> (u64, u64) {
        debug_assert!(hits1.len() <= 64 && hits2.len() <= 64);
        let (mut drop1, mut drop2) = (0u64, 0u64);
        for (a, &p1) in hits1.iter().enumerate() {
            for (b, &p2) in hits2.iter().enumerate() {
                let c = u64::from(self.lookup(p1, p2));
                drop1 |= c << a;
                drop2 |= c << b;
            }
        }
        (drop1, drop2)
    }

    /// The same for any number of hits.
    pub fn dropped_many(
        &self,
        hits1: &[u32],
        hits2: &[u32],
        drop1: &mut Vec<bool>,
        drop2: &mut Vec<bool>,
    ) {
        drop1.clear();
        drop1.resize(hits1.len(), false);
        drop2.clear();
        drop2.resize(hits2.len(), false);
        for (a, &p1) in hits1.iter().enumerate() {
            for (b, &p2) in hits2.iter().enumerate() {
                if self.lookup(p1, p2) {
                    drop1[a] = true;
                    drop2[b] = true;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hits::pack;

    fn prefix(ic: &[f64]) -> Vec<f64> {
        let mut out = vec![0.0];
        for v in ic {
            out.push(out.last().unwrap() + v);
        }
        out
    }

    fn drops(t: &ConflictTable, a: u32, b: u32) -> bool {
        t.dropped(&[a], &[b]) == (1, 1)
    }

    #[test]
    fn containment_adjacency_and_distance() {
        let mut t = ConflictTable::default();
        t.build(&prefix(&[0.0; 6]), &prefix(&[0.0; 3]), 100.0);
        for start in [10, 11, 13] {
            assert!(drops(&t, pack(10, false), pack(start, true)), "{start}");
        }
        // Partial overlap with no information, adjacency and far apart.
        for start in [8, 9, 14, 15, 16, 7, 1, 1000] {
            assert!(!drops(&t, pack(10, false), pack(start, false)), "{start}");
        }
    }

    #[test]
    fn partial_overlap_picks_columns_by_strand() {
        // Motif 1 is informative in its last columns, motif 2 in its first.
        let mut t = ConflictTable::default();
        t.build(
            &prefix(&[0.0, 0.0, 3.0, 3.0]),
            &prefix(&[3.0, 3.0, 0.0, 0.0]),
            5.0,
        );
        let at = |s1, m1, s2, m2| drops(&t, pack(s1, m1), pack(s2, m2));
        assert!(at(10, false, 12, false));
        assert!(!at(10, true, 12, false));
        assert!(!at(10, false, 12, true));
        // Motif 2 first: its high end meets the low end of motif 1.
        assert!(!at(12, false, 10, false));
        assert!(at(12, true, 10, true));
    }

    #[test]
    fn threshold_is_strict() {
        let ic = prefix(&[2.0, 2.0, 2.0]);
        assert!(!conflicts(&ic, &ic, 1, false, false, 4.0));
        assert!(conflicts(&ic, &ic, 1, false, false, 3.999));
    }

    #[test]
    fn table_and_many_agree() {
        let (a, b) = (prefix(&[1.0, 2.0, 3.0, 0.5, 1.5]), prefix(&[2.5, 0.1, 1.9]));
        let mut t = ConflictTable::default();
        t.build(&a, &b, 2.0);
        let hits1: Vec<u32> = (0..9).map(|i| pack(20 + i, i % 2 == 0)).collect();
        let hits2: Vec<u32> = (0..7).map(|i| pack(18 + 3 * i, i % 3 == 0)).collect();
        let (m1, m2) = t.dropped(&hits1, &hits2);
        let (mut v1, mut v2) = (Vec::new(), Vec::new());
        t.dropped_many(&hits1, &hits2, &mut v1, &mut v2);
        for (i, &d) in v1.iter().enumerate() {
            assert_eq!(d, m1 >> i & 1 == 1);
        }
        for (i, &d) in v2.iter().enumerate() {
            assert_eq!(d, m2 >> i & 1 == 1);
        }
        for &p1 in &hits1 {
            for &p2 in &hits2 {
                let offset = i64::from(coordinate(p2)) - i64::from(coordinate(p1));
                assert_eq!(
                    t.lookup(p1, p2),
                    conflicts(&a, &b, offset, p1 >> 31 == 1, p2 >> 31 == 1, 2.0)
                );
            }
        }
    }
}
