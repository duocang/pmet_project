//! Compatibility rounding and the tail probabilities of the promoter score.
//!
//! No expression here may be contracted into a fused multiply-add; Rust never
//! does that on its own.

use std::hint::black_box;

/// Not `LN_10`: the truncated value is part of the output format.
#[allow(clippy::approx_constant)]
const LN_10_COMPAT: f64 = 2.30258509299405;

/// Ten significant digits, with `log10` taken from the library.
pub fn round10(v: f64) -> f64 {
    if v == 0.0 {
        return 0.0;
    }
    round10_with(v, v.abs().log10())
}

/// Ten significant digits as applied to hit scores and p-values, where the
/// logarithm is derived from `ln`.
pub fn round10_hit(v: f64) -> f64 {
    if v == 0.0 {
        return 0.0;
    }
    round10_with(v, v.abs().ln() / LN_10_COMPAT)
}

fn round10_with(v: f64, log10: f64) -> f64 {
    // `black_box` keeps this a real call to `pow`.
    let z = black_box(10.0_f64).powf((9.0 - log10).ceil());
    // z overflows below about 1e-299; such a value keeps all its digits.
    if z.is_infinite() {
        return v;
    }
    let magnitude = (z * v.abs()).round_ties_even() / z;
    if v < 0.0 {
        -magnitude
    } else {
        magnitude
    }
}

fn ln_choose(n: u64, i: u64) -> f64 {
    let mut sum = 0.0;
    for j in 1..=i {
        sum += ((n - i + j) as f64 / j as f64).ln();
    }
    sum
}

/// `P(X >= m)` for `X ~ Binomial(n, p)`.
pub fn binomial_tail(m: u64, n: u64, p: f64) -> f64 {
    if p >= 1.0 {
        return 1.0;
    }
    if p <= 0.0 || m > n {
        return 0.0;
    }
    let ln_p = p.ln();
    let ln_q = (-p).ln_1p();
    let pmf = |i: u64| (ln_choose(n, i) + i as f64 * ln_p + (n - i) as f64 * ln_q).exp();
    if m as f64 > n as f64 * p {
        let mut t = pmf(m);
        let mut sum = t;
        let odds = p / (1.0 - p);
        for i in m..n {
            t = t * ((n - i) as f64 / (i + 1) as f64) * odds;
            sum += t;
            if t <= sum * 1e-18 {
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

/// `P(X >= m)` for `X ~ Poisson(n p)`.
pub fn poisson_tail(m: u64, n: u64, p: f64) -> f64 {
    let lambda = n as f64 * p;
    if lambda <= 0.0 {
        return 0.0;
    }
    let ln_lambda = lambda.ln();
    if m as f64 > lambda {
        let mut ln_factorial = 0.0;
        for j in 1..=m {
            ln_factorial += (j as f64).ln();
        }
        let mut t = (-lambda + m as f64 * ln_lambda - ln_factorial).exp();
        let mut sum = t;
        let mut i = m;
        loop {
            t = t * lambda / (i + 1) as f64;
            sum += t;
            if t <= sum * 1e-18 || t.is_nan() {
                break;
            }
            i += 1;
        }
        sum.min(1.0)
    } else {
        let mut cdf = 0.0;
        let mut ln_factorial = 0.0;
        for i in 0..m {
            if i > 0 {
                ln_factorial += (i as f64).ln();
            }
            cdf += (-lambda + i as f64 * ln_lambda - ln_factorial).exp();
        }
        (1.0 - cdf).max(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounding_keeps_ten_digits() {
        assert_eq!(round10(0.0), 0.0);
        assert_eq!(round10(1.0), 1.0);
        assert_eq!(round10(1.23456789012345), 1.234567890);
        assert_eq!(round10_hit(-15.68627450980392), -15.68627451);
        assert_eq!(round10_hit(8.537387003e-6), 8.537387003e-6);
        assert_eq!(round10(1.234567890123e-305), 1.234567890123e-305);
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() <= 1e-12 * a.abs().max(b.abs()), "{a} vs {b}");
    }

    #[test]
    fn binomial_matches_closed_forms() {
        assert_eq!(binomial_tail(1, 10, 1.0), 1.0);
        assert_eq!(binomial_tail(1, 10, 0.0), 0.0);
        assert_eq!(binomial_tail(11, 10, 0.5), 0.0);
        close(binomial_tail(10, 10, 0.1), 1e-10);
        close(binomial_tail(1, 10, 0.5), 1.0 - 0.5_f64.powi(10));
        close(binomial_tail(2, 3, 0.2), 3.0 * 0.04 * 0.8 + 0.008);
        // Tiny tails keep their relative precision.
        close(binomial_tail(1, 1000, 1e-30), 1e-27);
    }

    #[test]
    fn poisson_matches_closed_forms() {
        assert_eq!(poisson_tail(1, 10, 0.0), 0.0);
        close(poisson_tail(1, 10, 0.2), 1.0 - (-2.0_f64).exp());
        close(
            poisson_tail(3, 10, 0.4),
            1.0 - (-4.0_f64).exp() * (1.0 + 4.0 + 8.0),
        );
        close(poisson_tail(1, 1000, 1e-30), 1e-27);
    }
}
