//! Overlap removal and the score of one (motif, sequence) pair.

use crate::scan::key_position;
use pmet_common::stats;

/// Smallest slice of best keys that is sorted before looking at the rest.
const FIRST_BATCH: usize = 32;

/// Greedily picks, in key order, up to `limit` hits that do not overlap.
/// `keys` is consumed as scratch space.
pub fn non_overlapping(keys: &mut [u64], width: usize, limit: usize, chosen: &mut Vec<u64>) {
    chosen.clear();
    let clashes = |chosen: &[u64], key: u64| {
        chosen
            .iter()
            .any(|&kept| (key_position(kept).abs_diff(key_position(key)) as usize) < width)
    };
    // Usually the answer lies among a few of the smallest keys, so order only as
    // many as needed.
    let mut batch = limit.saturating_mul(4).max(FIRST_BATCH);
    let mut done = 0;
    while done < keys.len() {
        let rest = &mut keys[done..];
        let take = batch.min(rest.len());
        if take < rest.len() {
            rest.select_nth_unstable(take);
        }
        rest[..take].sort_unstable();
        for &key in &rest[..take] {
            if !clashes(chosen, key) {
                chosen.push(key);
                if chosen.len() == limit {
                    return;
                }
            }
        }
        done += take;
        batch = batch.saturating_mul(2);
    }
}

#[derive(Clone, Copy)]
pub enum Tail {
    Binomial,
    Poisson,
}

/// Best score over the prefixes of the chosen hits, and the length of that
/// prefix (the shortest one on ties). `ln_pvalues` follow the chosen order.
pub fn best_prefix(ln_pvalues: impl Iterator<Item = f64>, sites: u64, tail: Tail) -> (f64, usize) {
    let mut sum = 0.0;
    let mut best = (f64::NAN, 0);
    for (index, ln_p) in ln_pvalues.enumerate() {
        sum += ln_p;
        let m = index as u64 + 1;
        let mean = stats::round10((sum / m as f64).exp());
        let p = stats::round10(match tail {
            Tail::Binomial => stats::binomial_tail(m, sites, mean),
            Tail::Poisson => stats::poisson_tail(m, sites as f64 * mean),
        });
        // A value that is not a number (rounding overflows below about 1e-299)
        // never beats a number.
        if best.1 == 0 || p < best.0 || (best.0.is_nan() && !p.is_nan()) {
            best = (p, index + 1);
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::hit_key;

    fn naive(keys: &[u64], width: usize, limit: usize) -> Vec<u64> {
        let mut sorted = keys.to_vec();
        sorted.sort_unstable();
        let mut kept: Vec<u64> = Vec::new();
        for k in sorted {
            let start = i64::from(key_position(k));
            let free = kept.iter().all(|&o| {
                let other = i64::from(key_position(o));
                start + width as i64 - 1 < other || other + width as i64 - 1 < start
            });
            if free && kept.len() < limit {
                kept.push(k);
            }
        }
        kept
    }

    #[test]
    fn selection_matches_full_sort() {
        let mut x = 7u64;
        let mut chosen = Vec::new();
        for round in 0..300usize {
            let mut keys = Vec::new();
            for i in 0..(round * 3) % 400 {
                x = x
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                let position = ((x >> 20) % (1 + round as u64 * 2)) as u32;
                let key = hit_key((x >> 50) as u32 % 9, position, i as u32 % 2);
                if !keys.contains(&key) {
                    keys.push(key);
                }
            }
            let (width, limit) = (1 + round % 11, 1 + round % 40);
            let expected = naive(&keys, width, limit);
            non_overlapping(&mut keys, width, limit, &mut chosen);
            assert_eq!(chosen, expected);
        }
    }

    #[test]
    fn a_palindromic_site_resolves_to_the_forward_strand() {
        let mut keys = vec![hit_key(3, 20, 1), hit_key(3, 20, 0)];
        let mut chosen = Vec::new();
        non_overlapping(&mut keys, 8, 5, &mut chosen);
        assert_eq!(chosen, [hit_key(3, 20, 0)]);
    }

    #[test]
    fn ties_keep_the_shortest_prefix() {
        // p-values of 1 give a tail of 1 for every prefix.
        assert_eq!(
            best_prefix([0.0, 0.0].into_iter(), 100, Tail::Binomial),
            (1.0, 1)
        );
        let (score, len) = best_prefix(
            [1e-6_f64.ln(), 1e-6_f64.ln()].into_iter(),
            100,
            Tail::Binomial,
        );
        assert_eq!(len, 2);
        assert!(score < 1e-7);
    }
}
