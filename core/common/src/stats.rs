//! Compatibility rounding and the tail probabilities of the promoter score.
//! Indexing scores promoters with them and pairing recomputes the same score, so
//! the results must match to the last bit: floating point operations are written
//! in the order the specs give them, and must not be "simplified". Rust never
//! contracts them into a fused multiply-add on its own.

use std::sync::LazyLock;

/// A series stops once a term no longer matters to the sum.
const STOP_RATIO: f64 = 1e-18;

/// Not `LN_10`: the truncated value is part of the output format.
#[allow(clippy::approx_constant)]
const LN_10_COMPAT: f64 = 2.30258509299405;

/// No finite value asks for a smaller exponent: `9 - log10(f64::MAX)` is about
/// -299.3.
const MIN_EXPONENT: i32 = -300;
const MAX_EXPONENT: i32 = 308;

/// The double nearest to each power of ten. The platform `pow` is not used:
/// glibc misses the nearest double for 1e23 and 1e210, which moved the last bit
/// of some p-values between Linux and macOS.
static POWERS_OF_TEN: LazyLock<[f64; (MAX_EXPONENT - MIN_EXPONENT + 1) as usize]> =
    LazyLock::new(|| {
        std::array::from_fn(|i| {
            // Parsing is correctly rounded, and these strings always parse.
            format!("1e{}", MIN_EXPONENT + i as i32)
                .parse()
                .unwrap_or(f64::NAN)
        })
    });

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
    let exponent = (9.0 - log10).ceil();
    if !exponent.is_finite() {
        // `v` itself is infinite or not a number.
        return f64::NAN;
    }
    // The scale factor overflows below about 1e-299; such a value keeps all its
    // digits.
    if exponent > f64::from(MAX_EXPONENT) {
        return v;
    }
    let z = POWERS_OF_TEN[(exponent as i32 - MIN_EXPONENT) as usize];
    // The quotient is returned as computed, even when it is not the nearest
    // double to the ten digit decimal.
    let magnitude = (z * v.abs()).round_ties_even() / z;
    if v < 0.0 {
        -magnitude
    } else {
        magnitude
    }
}

/// `ln C(n, i)`.
pub fn ln_choose(n: u64, i: u64) -> f64 {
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
        // Above the mean: sum the tail itself, which keeps tiny values.
        let mut t = pmf(m);
        let mut sum = t;
        let odds = p / (1.0 - p);
        for i in m..n {
            t = t * ((n - i) as f64 / (i + 1) as f64) * odds;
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

/// `P(X >= m)` for `X ~ Poisson(lambda)`.
pub fn poisson_tail(m: u64, lambda: f64) -> f64 {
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
            if t <= sum * STOP_RATIO || t.is_nan() {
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

    fn close(a: f64, b: f64, relative: f64) {
        assert!(
            (a - b).abs() <= relative * a.abs().max(b.abs()),
            "{a} vs {b}"
        );
    }

    fn choose(n: u64, k: u64) -> f64 {
        (0..k).fold(1.0, |acc, i| acc * (n - i) as f64 / (i + 1) as f64)
    }

    #[test]
    fn rounding_keeps_ten_digits() {
        assert_eq!(round10(0.0), 0.0);
        assert_eq!(round10(1.0), 1.0);
        assert_eq!(round10(1.23456789012345), 1.234567890);
        assert_eq!(round10(0.123456789012345), 0.123456789);
        assert_eq!(round10(-123456.7890123), -123456.789);
        assert_eq!(round10(1.23456789049e-30), 1234567890.0 / 1e39);
        // The scale factor overflows: the value is returned unchanged.
        assert_eq!(round10(1.234567890123e-305), 1.234567890123e-305);
        assert_eq!(round10(5e-324), 5e-324);
        assert_eq!(round10_hit(-15.68627450980392), -15.68627451);
        assert_eq!(round10_hit(8.537387003e-6), 8.537387003e-6);
    }

    #[test]
    fn rounding_scales_by_the_nearest_power_of_ten() {
        // 1e23 lies between two doubles; the literal is the nearest, ties to even.
        assert_eq!(round10_hit(2.1894380171e-14), 2189438017.0 / 1e23);
        assert_eq!(round10(1.2345678901e-201), 1234567890.0 / 1e210);
        // The far end of the table: a negative exponent.
        assert!((round10(1.234567890123e300) / 1.23456789e300 - 1.0).abs() < 1e-12);
        assert!(round10(f64::INFINITY).is_nan());
        assert!(round10(f64::NAN).is_nan());
    }

    #[test]
    fn binomial_matches_direct_sums() {
        for &(m, n, p) in &[(1, 20, 0.001), (3, 40, 0.01), (5, 30, 0.5), (2, 10, 0.9)] {
            let direct: f64 = (m..=n)
                .map(|i| choose(n, i) * f64::powi(p, i as i32) * f64::powi(1.0 - p, (n - i) as i32))
                .sum();
            close(binomial_tail(m, n, p), direct, 1e-9);
        }
        assert_eq!(binomial_tail(1, 10, 1.0), 1.0);
        assert_eq!(binomial_tail(1, 10, 0.0), 0.0);
        assert_eq!(binomial_tail(11, 10, 0.5), 0.0);
        close(binomial_tail(10, 10, 0.1), 1e-10, 1e-12);
        close(binomial_tail(2, 3, 0.2), 3.0 * 0.04 * 0.8 + 0.008, 1e-12);
        // Tiny tails keep their relative precision where 1 - CDF would cancel.
        close(binomial_tail(1, 1000, 1e-30), 1e-27, 1e-12);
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
            assert!(
                (poisson_tail(m, lambda) - (1.0 - below)).abs() < 1e-12,
                "{m} {lambda}"
            );
        }
        assert_eq!(poisson_tail(1, 0.0), 0.0);
        close(poisson_tail(1, 1000.0 * 1e-30), 1e-27, 1e-12);
    }
}
