#include <math.h>

#include "pmet.h"

static double round_with_log(double v, double log10_v) {
  const double z = pow(10.0, ceil(9 - log10_v));
  return isinf(z) ? v : copysign(rint(z * fabs(v)) / z, v);
}

double round10(double v) {
  return v == 0 ? 0 : round_with_log(v, log10(fabs(v)));
}

double round10_meme(double v) {
  return v == 0 ? 0 : round_with_log(v, log(fabs(v)) / 2.30258509299405);
}

static double binomial_pmf(size_t i, size_t n, double p) {
  double choose = 0.0; /* ln C(n, i) */
  for (size_t j = 1; j <= i; j++)
    choose += log((double)(n - i + j) / (double)j);
  return exp(choose + (double)i * log(p) + (double)(n - i) * log1p(-p));
}

/* A small tail is summed directly: 1 - CDF cancels to noise near 1e-16. */
double binomial_tail(size_t m, size_t n, double p) {
  if (m == 0 || p >= 1)
    return 1.0;
  if (p <= 0 || m > n)
    return 0.0;
  if ((double)m > (double)n * p) {
    double t = binomial_pmf(m, n, p), sum = t;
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
    cdf += binomial_pmf(i, n, p);
  return 1 - cdf > 0 ? 1 - cdf : 0.0;
}

static double poisson_pmf(size_t i, double lambda) {
  double factorial = 0.0; /* ln i! */
  for (size_t j = 1; j <= i; j++)
    factorial += log((double)j);
  return exp(-lambda + (double)i * log(lambda) - factorial);
}

double poisson_tail(size_t m, double lambda) {
  if (m == 0)
    return 1.0;
  if (lambda <= 0)
    return 0.0;
  if ((double)m > lambda) {
    double t = poisson_pmf(m, lambda), sum = t;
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
    cdf += poisson_pmf(i, lambda);
  return 1 - cdf > 0 ? 1 - cdf : 0.0;
}
