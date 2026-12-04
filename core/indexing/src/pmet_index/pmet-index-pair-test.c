#include "pmet-index-pair-test.h"

#include <float.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

/* Round x to `d` significant digits. Used to absorb the last-bit differences
 * between libm implementations (Linux glibc vs. macOS libm) so the test gives
 * the same chosen prefix on both platforms — see the cross-platform-precision
 * thread in docs/TODO.md. Originally lived in pmet-index-FimoFile.c; moved here
 * with its only remaining caller. */
static double roundToSignificantDigits(double x, int d) {
  if (x == 0.0)
    return 0.0;
  const double z = pow(10.0, ceil(d - 1 - log10(fabs(x))));
  /* z overflows below about 1e-299; such a value keeps all its digits. */
  return isinf(z) ? x : copysign(rint(z * fabs(x)) / z, x);
}

bool motifsOverlap(MotifHit* m1, MotifHit* m2) {
  if (!m1 || !m2)
    return false;
  /* Defensive: a malformed hit with start > stop can't overlap anything. */
  if (m1->startPos > m1->stopPos || m2->startPos > m2->stopPos)
    return false;
  return !(m1->stopPos < m2->startPos || m1->startPos > m2->stopPos);
}

/* log C(n, i) as a running sum; i is at most the number of kept hits on the
 * path that matters, so this stays accurate where lgamma differences do not. */
static double lnChoose(size_t n, size_t i) {
  double acc = 0.0;
  for (size_t j = 1; j <= i; j++)
    acc += log((double)(n - i + j) / (double)j);
  return acc;
}

static double binomialPmf(size_t i, size_t n, double p) {
  return exp(lnChoose(n, i) + (double)i * log(p) + (double)(n - i) * log1p(-p));
}

/* P(X >= m) for X ~ Binomial(n, p). A small tail is summed directly, because
 * 1 - CDF cancels to noise once the tail drops towards 1e-16. */
double binomialTail(size_t m, size_t n, double p) {
  if (m == 0 || p >= 1)
    return 1.0;
  if (p <= 0 || m > n)
    return 0.0;

  if ((double)m > (double)n * p) {
    double t = binomialPmf(m, n, p);
    double sum = t;
    for (size_t i = m; i < n; i++) {
      t = t * ((double)(n - i) / (double)(i + 1)) * (p / (1 - p));
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return sum < 1.0 ? sum : 1.0;
  }
  double cdf = 0.0;
  for (size_t i = 0; i < m; i++)
    cdf += binomialPmf(i, n, p);
  return 1 - cdf > 0 ? 1 - cdf : 0.0;
}

static double poissonPmf(size_t i, double lambda) {
  double acc = 0.0;
  for (size_t j = 1; j <= i; j++)
    acc += log((double)j);
  return exp(-lambda + (double)i * log(lambda) - acc);
}

/* P(X >= m) for X ~ Poisson(lambda). */
double poissonTail(size_t m, double lambda) {
  if (m == 0)
    return 1.0;
  if (lambda <= 0)
    return 0.0;

  if ((double)m > lambda) {
    double t = poissonPmf(m, lambda);
    double sum = t;
    for (size_t i = m;; i++) {
      t = t * lambda / (double)(i + 1);
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return sum < 1.0 ? sum : 1.0;
  }
  double cdf = 0.0;
  for (size_t i = 0; i < m; i++)
    cdf += poissonPmf(i, lambda);
  return 1 - cdf > 0 ? 1 - cdf : 0.0;
}

Pair geometricBinTest(MotifHitVector* hitsVec, size_t promoterLength, size_t motifLength, int strands, bool poisson) {
  if (!hitsVec || !hitsVec->hits || hitsVec->size == 0) {
    fprintf(stderr, "Error: No hits provided to geometricBinTest.\n");
    exit(EXIT_FAILURE);
  }
  if (motifLength == 0 || promoterLength < motifLength) {
    fprintf(stderr, "Error: Sequence %s has hits but is listed as shorter (%zu) than the motif (%zu).\n",
            hitsVec->hits[0].sequence_name ? hitsVec->hits[0].sequence_name : "?", promoterLength, motifLength);
    exit(EXIT_FAILURE);
  }

  /* Every start position on every scanned strand is a candidate. */
  const size_t possibleLocations = (size_t)strands * (promoterLength - motifLength + 1);

  /* Walk prefixes 1..N of the p-value-sorted hits. For each, take the
   * geometric mean as the per-trial success probability and ask how
   * surprising it is to see at least that many hits. Keep the best prefix;
   * the shortest wins ties. */
  double lowestScore = DBL_MAX;
  size_t lowestIdx = 0;
  double logSum = 0.0;

  for (size_t k = 0; k < (size_t)hitsVec->size; k++) {
    logSum += log(hitsVec->hits[k].pVal);
    /* Round to 10 significant digits so cross-platform libm differences in
     * the LSBs don't bleed into the chosen prefix index. */
    const double geom = roundToSignificantDigits(exp(logSum / (double)(k + 1)), 10);
    double tail = poisson ? poissonTail(k + 1, (double)possibleLocations * geom)
                          : binomialTail(k + 1, possibleLocations, geom);
    tail = roundToSignificantDigits(tail, 10);

    if (tail < lowestScore) {
      lowestScore = tail;
      lowestIdx = k;
    }
  }

  return (Pair){.idx = (long)lowestIdx, .score = lowestScore};
}
