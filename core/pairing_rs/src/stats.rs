//! Numerics of the spec. Floating point operations are written in the order the
//! spec gives them; results must match to the last bit, so do not "simplify".

const STOP_RATIO: f64 = 1e-18;

/// Rounds to 10 significant digits; values too small for the scale factor to be
/// finite (below about 1e-299) are returned unchanged.
pub fn round10(v: f64) -> f64 {
    if v == 0.0 {
        return 0.0;
    }
    let a = v.abs();
    // The opaque base keeps the call a real `pow` instead of `exp10`.
    let z = std::hint::black_box(10.0_f64).powf((9.0 - a.log10()).ceil());
    if z.is_infinite() {
        return v;
    }
    v.signum() * (z * a).round_ties_even() / z
}

fn ln_choose(n: u64, i: u64) -> f64 {
    let mut sum = 0.0;
    for j in 1..=i {
        sum += ((n - i + j) as f64 / j as f64).ln();
    }
    sum
}

/// P(X >= m) for X ~ Binomial(n, p).
pub fn binomial_tail(m: u64, n: u64, p: f64) -> f64 {
    if p >= 1.0 {
        return 1.0;
    }
    if p <= 0.0 || m > n {
        return 0.0;
    }
    let pmf = |i: u64| (ln_choose(n, i) + i as f64 * p.ln() + (n - i) as f64 * (-p).ln_1p()).exp();
    if m as f64 > n as f64 * p {
        let mut t = pmf(m);
        let mut sum = t;
        for i in m..n {
            t = t * ((n - i) as f64 / (i + 1) as f64) * (p / (1.0 - p));
            sum += t;
            if t <= sum * STOP_RATIO {
                break;
            }
        }
        sum.min(1.0)
    } else {
        let mut cdf = 0.0;
        for i in 0..m {
            cdf += pmf(i);
        }
        (1.0 - cdf).max(0.0)
    }
}

/// P(X >= m) for X ~ Poisson(lambda).
pub fn poisson_tail(m: u64, lambda: f64) -> f64 {
    if lambda <= 0.0 {
        return 0.0;
    }
    let pmf = |i: u64| {
        let mut ln_fact = 0.0;
        for j in 1..=i {
            ln_fact += (j as f64).ln();
        }
        (-lambda + i as f64 * lambda.ln() - ln_fact).exp()
    };
    if m as f64 > lambda {
        let mut t = pmf(m);
        let mut sum = t;
        let mut i = m;
        loop {
            t = t * lambda / (i + 1) as f64;
            sum += t;
            i += 1;
            if t <= sum * STOP_RATIO {
                break;
            }
        }
        sum.min(1.0)
    } else {
        let mut cdf = 0.0;
        for i in 0..m {
            cdf += pmf(i);
        }
        (1.0 - cdf).max(0.0)
    }
}

/// The homotypic statistic of a prefix of `m` p-values whose logarithms sum to
/// `ln_sum`, among `sites` possible sites.
fn prefix_score(ln_sum: f64, m: u64, sites: u64, poisson: bool) -> f64 {
    let mean = round10((ln_sum / m as f64).exp());
    round10(if poisson {
        poisson_tail(m, sites as f64 * mean)
    } else {
        binomial_tail(m, sites, mean)
    })
}

// Limits inside which `Bounds` may decide without evaluating the statistic.
/// Far from underflow, where the bounds below lose their relative accuracy.
const BOUND_FLOOR: f64 = -600.0;
/// In natural log units; far above the rounding of the statistic (about 1e-9).
const BOUND_MARGIN: f64 = 1e-5;
const BOUND_MAX_PREFIX: u64 = 1000;

/// Cheap brackets of a prefix statistic. With `U = C(n, m) g^m` for the binomial
/// (`(n g)^m / m!` for Poisson) and `g` the geometric mean, the tail lies
/// between `pmf(m)` and `U`, and `ln pmf(m) >= ln U - loss` where `loss` is
/// `(n - m) p / (1 - p)` (`n p` for Poisson) for any `p >= g`.
#[derive(Clone, Copy)]
enum Verdict {
    Within,
    Above,
    Unknown,
}

fn bound(ln_upper: f64, loss: f64, ln_limit: f64) -> Verdict {
    if ln_upper < ln_limit - BOUND_MARGIN {
        Verdict::Within
    } else if ln_upper - loss > ln_limit + BOUND_MARGIN {
        Verdict::Above
    } else {
        Verdict::Unknown
    }
}

/// Whether the score of a promoter, the minimum statistic over the prefixes of
/// `pvalues` (ascending), is at most `limit`.
///
/// The answer is exactly that of evaluating `prefix_score` for each prefix; most
/// prefixes are settled by rigorous bounds that need far fewer library calls.
pub fn score_within<I: Iterator<Item = f64>>(
    pvalues: I,
    sites: u64,
    poisson: bool,
    limit: f64,
) -> bool {
    let ln_limit = limit.ln();
    let bounded = ln_limit > BOUND_FLOOR && ln_limit.is_finite();
    let mut ln_sum = 0.0;
    // ln C(n, m), or ln(n^m / m!) for Poisson.
    let mut ln_count = 0.0;
    for (p, m) in pvalues.zip(1u64..) {
        ln_sum += p.ln();
        if bounded && m <= sites && m <= BOUND_MAX_PREFIX {
            let free = if poisson { sites } else { sites - m + 1 };
            ln_count += (free as f64 / m as f64).ln();
            if ln_sum > BOUND_FLOOR {
                // `p` is the largest of the prefix.
                let loss = if poisson {
                    sites as f64 * p
                } else {
                    (sites - m) as f64 * p / (1.0 - p)
                };
                match bound(ln_count + ln_sum, loss, ln_limit) {
                    Verdict::Within => return true,
                    Verdict::Above => continue,
                    Verdict::Unknown => {}
                }
            }
        }
        if prefix_score(ln_sum, m, sites, poisson) <= limit {
            return true;
        }
    }
    false
}

/// Natural logarithms of factorials and the hypergeometric test built on them.
pub struct Hypergeometric {
    ln_fact: Vec<f64>,
}

impl Hypergeometric {
    pub fn new(universe: usize) -> Self {
        let mut ln_fact = Vec::with_capacity(universe + 1);
        ln_fact.push(0.0);
        let (mut sum, mut carry) = (0.0_f64, 0.0_f64);
        for i in 1..=universe {
            let y = (i as f64).ln() - carry;
            let t = sum + y;
            carry = (t - sum) - y;
            sum = t;
            ln_fact.push(sum);
        }
        Hypergeometric { ln_fact }
    }

    /// P(X >= k) when `n` of the universe are drawn and `big_k` are marked.
    /// `k` must be a possible overlap, i.e. at most `min(n, big_k)`.
    pub fn upper_tail(&self, k: u64, n: u64, big_k: u64) -> f64 {
        if k == 0 {
            return 1.0;
        }
        let big_n = self.ln_fact.len() as u64 - 1;
        let lf = |i: u64| self.ln_fact[i as usize];
        let log_pmf = |x: u64| {
            (lf(big_k) - lf(x) - lf(big_k - x))
                + (lf(big_n - big_k) - lf(n - x) - lf(big_n + x - big_k - n))
                - (lf(big_n) - lf(n) - lf(big_n - n))
        };
        let (mut t, mut s) = (1.0_f64, 1.0_f64);
        if k * big_n > big_k * n {
            for x in k..n.min(big_k) {
                let num = (big_k - x) as f64 * (n - x) as f64;
                let den = (x + 1) as f64 * (big_n + x + 1 - big_k - n) as f64;
                t = t * num / den;
                s += t;
                if t <= s * STOP_RATIO {
                    break;
                }
            }
            (log_pmf(k) + s.ln()).exp().min(1.0)
        } else {
            let lowest = (n + big_k).saturating_sub(big_n);
            if k <= lowest {
                return 1.0;
            }
            for x in (lowest + 1..k).rev() {
                let num = x as f64 * (big_n + x - big_k - n) as f64;
                let den = (big_k - x + 1) as f64 * (n - x + 1) as f64;
                t = t * num / den;
                s += t;
                if t <= s * STOP_RATIO {
                    break;
                }
            }
            (1.0 - (log_pmf(k - 1) + s.ln()).exp()).max(0.0)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() <= 1e-9 * b.abs()
    }

    fn choose(n: u64, k: u64) -> f64 {
        (0..k).fold(1.0, |acc, i| acc * (n - i) as f64 / (i + 1) as f64)
    }

    #[test]
    fn rounding() {
        assert_eq!(round10(0.0), 0.0);
        assert_eq!(round10(1.234567890123e-305), 1.234567890123e-305);
        assert_eq!(round10(5e-324), 5e-324);
        assert_eq!(round10(1.0), 1.0);
        assert_eq!(round10(0.123456789012345), 0.123456789);
        assert_eq!(round10(-123456.7890123), -123456.789);
        // The quotient is returned as computed, even when it is not the nearest
        // double to the ten digit decimal.
        assert_eq!(round10(1.23456789049e-30), 1234567890.0 / 1e39);
    }

    #[test]
    fn binomial_matches_direct_sums() {
        for &(m, n, p) in &[(1, 20, 0.001), (3, 40, 0.01), (5, 30, 0.5), (2, 10, 0.9)] {
            let direct: f64 = (m..=n)
                .map(|i| choose(n, i) * f64::powi(p, i as i32) * f64::powi(1.0 - p, (n - i) as i32))
                .sum();
            assert!(close(binomial_tail(m, n, p), direct), "{m} {n} {p}");
        }
        assert!(close(binomial_tail(1, 1000, 1e-30), 1e-27));
        assert_eq!(binomial_tail(3, 2, 0.5), 0.0);
        assert_eq!(binomial_tail(1, 2, 1.0), 1.0);
        assert_eq!(binomial_tail(1, 2, 0.0), 0.0);
    }

    #[test]
    fn poisson_matches_direct_sums() {
        for &(m, lambda) in &[(1u64, 0.01), (4, 0.5), (2, 7.0)] {
            let below: f64 = (0..m)
                .map(|i| {
                    f64::exp(-lambda) * f64::powi(lambda, i as i32)
                        / (1..=i).product::<u64>().max(1) as f64
                })
                .sum();
            let got = poisson_tail(m, lambda);
            assert!((got - (1.0 - below)).abs() < 1e-12, "{m} {lambda}");
        }
        assert_eq!(poisson_tail(1, 0.0), 0.0);
    }

    #[test]
    fn scores_use_geometric_means_of_prefixes() {
        let ln_sum = 1e-6_f64.ln() + 1e-4_f64.ln();
        assert_eq!(
            prefix_score(ln_sum, 2, 100, false),
            round10(binomial_tail(2, 100, 1e-5))
        );
    }

    /// The bounds must never change a decision, in particular right at a score.
    #[test]
    fn bounded_decision_equals_exact_minimum() {
        let mut state = 0x2545_F491_4F6C_DD1D_u64;
        let mut uniform = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1u64 << 53) as f64
        };
        for case in 0..20_000 {
            let hits = 1 + (uniform() * 7.0) as usize;
            let sites = 1 + (uniform() * uniform() * 4000.0) as u64;
            let floor = [-12.0, -6.0, -2.0, -320.0][case % 4];
            let mut p: Vec<f64> = (0..hits)
                .map(|_| 10f64.powf(floor * uniform()).clamp(5e-324, 1.0))
                .collect();
            if case % 11 == 0 {
                p[0] = 1.0;
            }
            p.sort_by(f64::total_cmp);
            for poisson in [false, true] {
                let mut ln_sum = 0.0;
                let scores: Vec<f64> = p
                    .iter()
                    .zip(1u64..)
                    .map(|(&v, m)| {
                        ln_sum += v.ln();
                        prefix_score(ln_sum, m, sites, poisson)
                    })
                    .collect();
                let best = scores.iter().copied().fold(f64::INFINITY, f64::min);
                let mut limits = vec![0.0, 1.0, 2.0, f64::INFINITY, -1.0, uniform()];
                limits.push(10f64.powf(-40.0 * uniform()));
                for &s in &scores {
                    limits.extend([s, s * (1.0 - 1e-9), s * (1.0 + 1e-9)]);
                    limits.extend([s * (1.0 - 3e-5), s * (1.0 + 3e-5), s * 1.3, s / 1.3]);
                }
                for limit in limits {
                    assert_eq!(
                        score_within(p.iter().copied(), sites, poisson, limit),
                        best <= limit,
                        "{p:?} {sites} {poisson} {limit}"
                    );
                }
            }
        }
    }

    #[test]
    fn hypergeometric_matches_direct_sums() {
        let (big_n, h) = (60, Hypergeometric::new(60));
        for n in [1, 7, 30, 59, 60] {
            for big_k in [0_u64, 1, 9, 31, 60] {
                let lowest = (n + big_k).saturating_sub(big_n);
                for k in lowest..=n.min(big_k) {
                    let direct: f64 = (k..=n.min(big_k))
                        .filter(|&x| n - x <= big_n - big_k)
                        .map(|x| choose(big_k, x) * choose(big_n - big_k, n - x) / choose(big_n, n))
                        .sum();
                    let got = h.upper_tail(k, n, big_k);
                    assert!(
                        (got - direct).abs() < 1e-9,
                        "{k} {n} {big_k}: {got} {direct}"
                    );
                }
            }
        }
    }
}
