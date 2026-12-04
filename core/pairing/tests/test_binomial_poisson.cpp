// Unit tests for binomialTail() and poissonTail() in motifComparison.cpp:
// P(X >= m), the recount's per-prefix score. They must keep relative precision
// for tiny tails, exactly as indexing computes them.

#include "test_runner.hpp"
#include "../src/motifComparison.hpp"

#include <cmath>

namespace {

// Reference binomial CDF — sums P(X = i) for i in [0, k) using
// exp(lgamma(...)) to avoid overflow on large n. Used as the oracle.
double binomialCdfReference(long k, long n, double p) {
  double cdf = 0.0;
  for (long i = 0; i < k; ++i) {
    double logChoose = std::lgamma((double)n + 1) -
                       std::lgamma((double)i + 1) -
                       std::lgamma((double)(n - i) + 1);
    cdf += std::exp(logChoose + i * std::log(p) + (n - i) * std::log(1 - p));
  }
  return cdf;
}

// Reference Poisson CDF up to and including k.
double poissonCdfReference(double lambda, int k) {
  double cdf = 0.0;
  for (int i = 0; i <= k; ++i) {
    double logPmf = i * std::log(lambda) - std::lgamma((double)i + 1) - lambda;
    cdf += std::exp(logPmf);
  }
  return cdf;
}

}  // namespace

TEST_CASE("binomialTail: m=0 is certain, m>n impossible") {
  REQUIRE_NEAR(motifComparison::binomialTail(0, 100, 0.5), 1.0, 1e-15);
  REQUIRE_NEAR(motifComparison::binomialTail(11, 10, 0.3), 0.0, 1e-15);
}

TEST_CASE("binomialTail: hand-computed n=4, p=0.5, m=3 is 5/16") {
  REQUIRE_NEAR(motifComparison::binomialTail(3, 4, 0.5), 0.3125, 1e-12);
}

TEST_CASE("binomialTail: matches the lgamma complement on a sweep") {
  struct Case { long m; long n; double p; };
  Case cases[] = {{3, 10, 0.5}, {1, 20, 0.1}, {15, 50, 0.4}, {7, 100, 0.05}};
  for (const auto& c : cases)
    REQUIRE_NEAR(motifComparison::binomialTail(c.m, c.n, c.p), 1 - binomialCdfReference(c.m, c.n, c.p), 1e-10);
}

TEST_CASE("binomialTail: keeps relative precision where 1 - CDF cancels") {
  REQUIRE_NEAR(motifComparison::binomialTail(2, 2000, 1e-12) / (1999000.0 * 1e-24), 1.0, 1e-8);
}

TEST_CASE("poissonTail: matches the complement and keeps tiny tails") {
  REQUIRE_NEAR(motifComparison::poissonTail(3, 2.5), 1 - poissonCdfReference(2.5, 2), 1e-12);
  REQUIRE_NEAR(motifComparison::poissonTail(2, 1e-9) / 5e-19, 1.0, 1e-8);
}

TEST_CASE("boundBinomialTail: never contradicts the exact tail") {
  const long ns[] = {8, 190, 1980, 20000};
  const double ps[] = {1e-12, 1e-5, 1e-3, 0.02, 0.4, 0.97};
  long settled = 0;
  for (long n : ns)
    for (double p : ps)
      for (long m = 1; m <= 8 && m <= n; ++m) {
        const double tail = motifComparison::binomialTail(m, n, p);
        const double limits[] = {tail * 0.5, tail * (1 - 1e-6), tail, tail * (1 + 1e-6), tail * 2, 0.05, 0.3};
        for (double limit : limits) {
          const int verdict = motifComparison::boundBinomialTail(m, n, p, limit);
          if (verdict > 0)
            REQUIRE(tail <= limit);
          if (verdict < 0)
            REQUIRE(tail > limit);
          settled += verdict != 0;
        }
      }
  REQUIRE(settled > 100);
}
