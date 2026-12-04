//! Integer position-specific scoring matrix and its exact p-value table.

use crate::meme::Motif;
use pmet_common::stats::round10_hit;

/// Compatibility constant used instead of an exact `1 / ln 2`.
#[allow(clippy::approx_constant)]
const LOG2_SCALE: f64 = 1.44269504;
const RANGE: f64 = 1000.0;
pub const NEVER: u32 = u32::MAX;

/// Everything about one motif that scanning and scoring need.
#[derive(Debug, Default)]
pub struct Model {
    pub width: usize,
    /// Integer scores per position, A, C, G, T order, forward strand.
    pub forward: Vec<[u32; 4]>,
    /// Reverse complement of `forward`.
    pub reverse: Vec<[u32; 4]>,
    offset: f64,
    scale: f64,
    /// Smallest integer score that passes the threshold. No score passes if it
    /// is larger than the largest possible sum.
    pub cutoff: u32,
    /// Indexed by `score - cutoff`: order of the rounded p-value (0 is the
    /// smallest), or `NEVER` if that score does not pass after all.
    ranks: Vec<u32>,
    /// Indexed by rank.
    pvalues: Vec<f64>,
    ln_pvalues: Vec<f64>,
    // Work buffers kept between motifs.
    pdf: Vec<f64>,
    next: Vec<f64>,
}

impl Model {
    /// Rebuilds the model for `motif`, reusing allocations.
    pub fn build(
        &mut self,
        motif: &Motif,
        background: &[f64; 4],
        pseudo: f64,
        threshold: f64,
    ) -> Result<(), String> {
        self.width = motif.width();
        let odds = log_odds(motif, background, pseudo);
        self.scale_to_integers(&odds)?;
        self.reverse.clear();
        self.reverse
            .extend(self.forward.iter().rev().map(|r| [r[3], r[2], r[1], r[0]]));
        self.distribution(background);
        self.threshold_tables(threshold);
        Ok(())
    }

    fn scale_to_integers(&mut self, odds: &[[f64; 4]]) -> Result<(), String> {
        let values = || odds.iter().flatten().copied();
        let mut lo = values().fold(f64::INFINITY, f64::min);
        let hi = values().fold(f64::NEG_INFINITY, f64::max);
        if values().any(|v| !v.is_finite()) {
            return Err("log-odds scores are not finite".into());
        }
        if hi == lo {
            lo = hi - 1.0;
        }
        let offset = lo.floor();
        let scale = (RANGE / (hi - offset)).floor();
        if !(scale >= 1.0 && scale.is_finite()) {
            return Err("log-odds range is too large to scale to integers".into());
        }
        self.offset = offset;
        self.scale = scale;
        self.forward.clear();
        self.forward.extend(
            odds.iter()
                .map(|row| row.map(|x| nint((x - offset) * scale).clamp(0.0, RANGE) as u32)),
        );
        Ok(())
    }

    /// Upper tail of the score distribution under the background, left in `pdf`.
    fn distribution(&mut self, background: &[f64; 4]) {
        let size = self.width * RANGE as usize + 1;
        for buffer in [&mut self.pdf, &mut self.next] {
            buffer.clear();
            buffer.resize(size, 0.0);
        }
        self.pdf[0] = 1.0;
        let mut top = 0; // largest sum reachable so far
        for row in &self.forward {
            let new_top = top + row.iter().copied().max().unwrap_or(0) as usize;
            self.next[..=new_top].fill(0.0);
            for (a, &score) in row.iter().enumerate() {
                let b = background[a];
                let target = &mut self.next[score as usize..=score as usize + top];
                for (new, &old) in target.iter_mut().zip(&self.pdf[..=top]) {
                    *new += old * b;
                }
            }
            std::mem::swap(&mut self.pdf, &mut self.next);
            top = new_top;
        }
        self.pdf[top + 1..].fill(0.0);
        for k in (0..size - 1).rev() {
            self.pdf[k] = (self.pdf[k] + self.pdf[k + 1]).min(1.0);
        }
    }

    fn threshold_tables(&mut self, threshold: f64) {
        let tail = &self.pdf;
        // Rounding moves a value by far less than this margin, and the tail never
        // increases, so scores before `start` cannot pass.
        let limit = threshold * (1.0 + 1e-8);
        let mut start = tail.partition_point(|&p| p > limit);
        while start < tail.len() && !passes(tail[start], threshold) {
            start += 1;
        }
        self.cutoff = start as u32;

        let rounded: Vec<f64> = tail[start..].iter().map(|&p| round10_hit(p)).collect();
        let mut order: Vec<u32> = (0..rounded.len() as u32)
            .filter(|&i| rounded[i as usize] <= threshold)
            .collect();
        order.sort_unstable_by(|&a, &b| {
            rounded[a as usize]
                .total_cmp(&rounded[b as usize])
                .then(b.cmp(&a))
        });
        self.ranks.clear();
        self.ranks.resize(rounded.len(), NEVER);
        self.pvalues.clear();
        self.ln_pvalues.clear();
        for i in order {
            let p = rounded[i as usize];
            if self.pvalues.last() != Some(&p) {
                self.pvalues.push(p);
                self.ln_pvalues.push(p.ln());
            }
            self.ranks[i as usize] = self.pvalues.len() as u32 - 1;
        }
    }

    pub fn max_sum(&self) -> u32 {
        (self.width * RANGE as usize) as u32
    }

    /// Rank of the p-value of a score that is at least `cutoff`.
    #[inline]
    pub fn rank(&self, score: u32) -> u32 {
        self.ranks[(score - self.cutoff) as usize]
    }

    pub fn pvalue(&self, rank: u32) -> f64 {
        self.pvalues[rank as usize]
    }

    pub fn ln_pvalue(&self, rank: u32) -> f64 {
        self.ln_pvalues[rank as usize]
    }

    /// Reported (rounded, unscaled) score of an integer sum.
    pub fn real_score(&self, sum: u32) -> f64 {
        round10_hit(f64::from(sum) / self.scale + self.width as f64 * self.offset)
    }
}

/// Whether a tail probability passes the site threshold once rounded. A value
/// that rounds to "not a number" does not.
fn passes(tail: f64, threshold: f64) -> bool {
    round10_hit(tail) <= threshold
}

/// Log-odds scores of the pseudocounted, row-normalised matrix.
fn log_odds(motif: &Motif, background: &[f64; 4], pseudo: f64) -> Vec<[f64; 4]> {
    let sites = motif.nsites;
    motif
        .rows
        .iter()
        .map(|row| {
            let mut m = *row;
            let sum = m[0] + m[1] + m[2] + m[3];
            if (sum - 1.0).abs() > 1e-5 {
                m = m.map(|v| v / sum);
            }
            let mut x = [0.0; 4];
            for a in 0..4 {
                let q = (m[a] * sites + pseudo * background[a]) / (sites + pseudo);
                let ratio = q / background[a];
                // A ratio of zero (only without pseudocounts) does not get a
                // log: the score itself is set to a value next to zero.
                x[a] = if ratio == 0.0 {
                    1e-300
                } else {
                    ratio.ln() * LOG2_SCALE
                };
            }
            x
        })
        .collect()
}

/// Round half away from zero as `trunc(v ± 0.5)`.
fn nint(v: f64) -> f64 {
    if v >= 0.0 {
        (v + 0.5).trunc()
    } else {
        (v - 0.5).trunc()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn motif(rows: Vec<[f64; 4]>) -> Motif {
        Motif {
            id: "m".into(),
            nsites: 20.0,
            rows,
        }
    }

    const BG: [f64; 4] = [0.3, 0.2, 0.2, 0.3];

    /// Tail probability by enumerating every word.
    fn brute_tail(model: &Model, sum: u32) -> f64 {
        let w = model.width;
        (0..4usize.pow(w as u32))
            .map(|word| {
                let letters = (0..w).map(|i| (word >> (2 * i)) & 3);
                let score: u32 = letters
                    .clone()
                    .enumerate()
                    .map(|(i, a)| model.forward[i][a])
                    .sum();
                let prob: f64 = letters.map(|a| BG[a]).product();
                if score >= sum {
                    prob
                } else {
                    0.0
                }
            })
            .sum()
    }

    #[test]
    fn tail_matches_enumeration_and_cutoff_is_minimal() {
        let m = motif(vec![
            [0.7, 0.1, 0.1, 0.1],
            [0.1, 0.2, 0.3, 0.4],
            [0.0, 0.0, 1.0, 0.0],
            [0.9, 0.05, 0.03, 0.02],
        ]);
        let threshold = 0.05;
        let mut model = Model::default();
        model.build(&m, &BG, 0.1, threshold).unwrap();
        for sum in (0..=model.max_sum()).step_by(37) {
            let expected = brute_tail(&model, sum);
            assert!((model.pdf[sum as usize] - expected).abs() < 1e-12);
        }
        let cut = model.cutoff;
        assert!(brute_tail(&model, cut) <= threshold * (1.0 + 1e-8));
        assert!(brute_tail(&model, cut - 1) > threshold);
        assert!(model.pvalue(model.rank(cut)) <= threshold);
        for s in cut + 1..=model.max_sum() {
            if model.rank(s) != NEVER {
                assert!(model.rank(s) <= model.rank(s - 1));
            }
        }
    }

    #[test]
    fn reverse_is_reverse_complement_and_flat_matrix_scales() {
        let mut model = Model::default();
        model
            .build(&motif(vec![[0.4, 0.3, 0.2, 0.1], [0.25; 4]]), &BG, 0.1, 1.0)
            .unwrap();
        let f = model.forward[0];
        assert_eq!(model.reverse[1], [f[3], f[2], f[1], f[0]]);
        // A matrix with a single distinct value must not divide by zero.
        model
            .build(&motif(vec![[0.25; 4]]), &[0.25; 4], 0.1, 1.0)
            .unwrap();
        assert_eq!(model.cutoff, 0);
    }

    #[test]
    fn zero_ratio_scores_next_to_zero() {
        let odds = log_odds(&motif(vec![[1.0, 0.0, 0.0, 0.0]]), &BG, 0.0);
        assert_eq!(odds[0][1], 1e-300);
        assert!((odds[0][0] - (1.0f64 / 0.3).ln() * LOG2_SCALE).abs() < 1e-15);
    }

    #[test]
    fn threshold_zero_passes_nothing() {
        let mut model = Model::default();
        model
            .build(&motif(vec![[0.4, 0.3, 0.2, 0.1]]), &BG, 0.1, 0.0)
            .unwrap();
        for s in model.cutoff..=model.max_sum() {
            assert!(model.rank(s) == NEVER || model.pvalue(model.rank(s)) == 0.0);
        }
    }
}
