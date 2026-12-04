// motifComparison.cpp — pairwise overlap filtering, geometric-binomial test,
// and hypergeometric coloc test for one motif pair. Original 2019 © Paul Brown.

#include "motifComparison.hpp"

#include <math.h>

#include <algorithm>
#include <exception>
#include <fstream>
#include <iostream>
#include <iterator>
#include <limits>
#include <stdexcept>

void motifComparison::reset() {
  genesInUniverseWithBothMotifs.clear();
  genesInClusterWithBothMotifs.clear();
  pval = 1.0;
}

void motifComparison::findIntersectingGenes(const motif& motif1, const motif& motif2, double ICthreshold,
                                            const std::vector<int>& promSizes, bool isPoisson) {
  reset();

  // Genes with at least one hit of each motif: the AND of the two bit sets,
  // visited in increasing gene id.
  const std::vector<std::uint64_t>& bits1 = motif1.geneBits();
  const std::vector<std::uint64_t>& bits2 = motif2.geneBits();
  const std::size_t words = std::min(bits1.size(), bits2.size());

  for (std::size_t w = 0; w < words; ++w) {
    for (std::uint64_t shared = bits1[w] & bits2[w]; shared; shared &= shared - 1) {
      const std::uint64_t bit = shared & -shared;
      const GeneId gene = static_cast<GeneId>(w * 64 + __builtin_ctzll(shared));
      const int promoterLength = promSizes[gene];
      if (!promoterLength)
        continue;

      // Mark every hit that takes part in a conflicting (too informative)
      // overlap. A promoter holds only a few hits per motif.
      if (promoterLength < motif1.getLength() || promoterLength < motif2.getLength())
        throw std::runtime_error("motif " + motif1.getMotifName() + " or " + motif2.getMotifName() +
                                 " has hits in a promoter shorter than itself");
      const std::size_t slot1 = motif1.slotAt(w, bit), slot2 = motif2.slotAt(w, bit);
      const HitSpan h1 = motif1.hitsAt(slot1);
      const HitSpan h2 = motif2.hitsAt(slot2);
      std::size_t kept1 = h1.count, kept2 = h2.count;
      bool clean = true; // most genes have no conflict: set up the masks lazily
      for (std::size_t i = 0; i < h1.count; ++i) {
        const motifInstance& a = h1.data[i];
        for (std::size_t j = 0; j < h2.count; ++j) {
          const motifInstance& b = h2.data[j];
          if (a.getEndPos() < b.getStartPos() || b.getEndPos() < a.getStartPos())
            continue;
          if (!motifInstancesOverlap(motif1, motif2, a, b, ICthreshold))
            continue;
          if (clean) {
            keep1.assign(h1.count, true);
            keep2.assign(h2.count, true);
            clean = false;
          }
          if (keep1[i]) {
            keep1[i] = false;
            --kept1;
          }
          if (keep2[j]) {
            keep2[j] = false;
            --kept2;
          }
        }
      }

      if (kept1 == 0 || kept2 == 0)
        continue; // gene loses both motifs after filtering

      // A motif that lost hits must still reach its own threshold with the
      // rest; one that kept them all still has the score that qualified it.
      if (clean || ((kept1 == h1.count || rememberedPass(motif1, slot1, keep1, promoterLength, isPoisson)) &&
                    (kept2 == h2.count || rememberedPass(motif2, slot2, keep2, promoterLength, isPoisson)))) {
        genesInUniverseWithBothMotifs.push_back(gene);
      }
    }
  }
}

bool motifComparison::motifInstancesOverlap(const motif& motif1, const motif& motif2, const motifInstance& m1Instance,
                                            const motifInstance& m2Instance, double ICthreshold) {
  // any that return true will be filtered out
  // this is defineOverlapsBetweenTwoMotifs in python code
  int m1Start = m1Instance.getStartPos();
  int m2Start = m2Instance.getStartPos();
  int m1End = m1Instance.getEndPos();
  int m2End = m2Instance.getEndPos();

  if ((m1Start < m2Start && m1End < m2Start) || (m2End < m1Start && m2End < m1End))
    return false; // no overlap so keep

  if ((m1Start >= m2Start && m1End <= m2End) || (m2Start >= m1Start && m2End <= m1End))
    return true; // one motif entirely with the other so reject

  if (m2Start > m1Start) {
    // Genomic-high end of motif1 and genomic-low end of motif2.
    int overlapLen = m1End - m2Start + 1;
    double m1IC = m1Instance.getStrand() == '-' ? motif1.getForwardICScore(overlapLen)
                                                 : motif1.getReverseICScore(overlapLen);
    double m2IC = m2Instance.getStrand() == '-' ? motif2.getReverseICScore(overlapLen)
                                                 : motif2.getForwardICScore(overlapLen);
    return std::min(m1IC, m2IC) > ICthreshold;
  } else {
    // Genomic-low end of motif1 and genomic-high end of motif2.
    int overlapLen = m2End - m1Start + 1;
    double m1IC = m1Instance.getStrand() == '-' ? motif1.getReverseICScore(overlapLen)
                                                 : motif1.getForwardICScore(overlapLen);
    double m2IC = m2Instance.getStrand() == '-' ? motif2.getForwardICScore(overlapLen)
                                                 : motif2.getReverseICScore(overlapLen);
    return std::min(m1IC, m2IC) > ICthreshold;
  }
}

bool motifComparison::geometricBinomialTest(const std::vector<bool>& motifLocationsToKeep, GeneId gene,
                                            int promoterLength, const motif& mt, bool isPoisson) {
  return recountPasses(mt.hitsFor(gene), motifLocationsToKeep, promoterLength, mt, isPoisson);
}

namespace {
double binomialPmf(long i, long n, double p) {
  double choose = 0.0; // ln C(n, i)
  for (long j = 1; j <= i; j++)
    choose += log(static_cast<double>(n - i + j) / static_cast<double>(j));
  return exp(choose + static_cast<double>(i) * log(p) + static_cast<double>(n - i) * log1p(-p));
}

double poissonPmf(long i, double lambda) {
  double factorial = 0.0; // ln i!
  for (long j = 1; j <= i; j++)
    factorial += log(static_cast<double>(j));
  return exp(-lambda + static_cast<double>(i) * log(lambda) - factorial);
}
} // namespace

bool motifComparison::rememberedPass(const motif& mt, std::size_t slot, const std::vector<bool>& keep,
                                     int promoterLength, bool isPoisson) {
  const HitSpan hits = mt.hitsAt(slot);
  if (hits.count > 5)
    return recountPasses(hits, keep, promoterLength, mt, isPoisson);
  unsigned mask = 0;
  for (std::size_t i = 0; i < hits.count; ++i)
    mask |= static_cast<unsigned>(keep[i]) << i;
  const int known = mt.recalledRecount(slot, mask, isPoisson);
  if (known)
    return known > 0;
  const bool passed = recountPasses(hits, keep, promoterLength, mt, isPoisson);
  mt.rememberRecount(slot, mask, isPoisson, passed);
  return passed;
}

// Does some prefix of the surviving hits score within the motif's threshold?
// Prefix scores are computed exactly as indexing does; the first one that
// passes settles it.
bool motifComparison::recountPasses(const HitSpan& hits, const std::vector<bool>& keep, int promoterLength,
                                    const motif& mt, bool isPoisson) {
  if (promoterLength < mt.getLength())
    throw std::runtime_error("motif " + mt.getMotifName() + " has hits in a promoter shorter than itself");
  const long locations = 2L * (promoterLength - mt.getLength() + 1);
  // Thresholds travel through text; allow for the last bit of that trip.
  const double limit = mt.getThreshold() * (1 + 1e-12);

  double logSum = 0.0;
  long m = 0;
  for (std::size_t i = 0; i < hits.count; ++i) {
    if (!keep[i])
      continue;
    logSum += log(hits.data[i].getPValue());
    ++m;
    const double gm = round10(exp(logSum / static_cast<double>(m)));
    if (!isPoisson) {
      const int settled = boundBinomialTail(m, locations, gm, limit);
      if (settled > 0)
        return true;
      if (settled < 0)
        continue;
    }
    const double tail = isPoisson ? poissonTail(m, static_cast<double>(locations) * gm)
                                  : binomialTail(m, locations, gm);
    // Rounding moves a value by less than one part in 1e9: only a tail close
    // to the limit needs it.
    if (tail < limit * (1 - 1e-8) || (tail <= limit * (1 + 1e-8) && round10(tail) <= limit))
      return true;
  }
  return false;
}

double motifComparison::round10(double v) {
  if (v == 0)
    return 0;
  const double z = pow(10.0, ceil(9 - log10(fabs(v))));
  return std::isinf(z) ? v : copysign(rint(z * fabs(v)) / z, v);
}


// Settles P(X >= m) against `limit` without summing the tail: +1 surely within,
// -1 surely above, 0 undecided. The margins dwarf rounding errors.
int motifComparison::boundBinomialTail(long m, long n, double p, double limit) {
  if (m <= 0 || m > n || !(p > 0 && p < 1))
    return 0;
  const double mean = static_cast<double>(n) * p;
  if (static_cast<double>(m) > mean) {
    // The first term is a lower bound; later ratios only shrink, so the
    // geometric series on the first ratio is an upper bound.
    const double first = binomialPmf(m, n, p);
    if (first > limit * (1 + 1e-8))
      return -1;
    const double ratio = (static_cast<double>(n - m) / static_cast<double>(m + 1)) * (p / (1 - p));
    return ratio < 1 && first / (1 - ratio) < limit * (1 - 1e-8) ? 1 : 0;
  }
  // m <= floor(mean) is at most the median, so the tail is at least one half.
  return limit < 0.49 && static_cast<double>(m) <= std::floor(mean) ? -1 : 0;
}

double motifComparison::binomialTail(long m, long n, double p) {
  if (m <= 0 || p >= 1)
    return 1.0;
  if (p <= 0 || m > n)
    return 0.0;
  if (static_cast<double>(m) > static_cast<double>(n) * p) {
    double t = binomialPmf(m, n, p), sum = t;
    for (long i = m; i < n; i++) {
      t = t * (static_cast<double>(n - i) / static_cast<double>(i + 1)) * (p / (1 - p));
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return std::min(sum, 1.0);
  }
  double cdf = 0.0;
  for (long i = 0; i < m; i++)
    cdf += binomialPmf(i, n, p);
  return std::max(0.0, 1 - cdf);
}

double motifComparison::poissonTail(long m, double lambda) {
  if (m <= 0)
    return 1.0;
  if (lambda <= 0)
    return 0.0;
  if (static_cast<double>(m) > lambda) {
    double t = poissonPmf(m, lambda), sum = t;
    for (long i = m;; i++) {
      t = t * lambda / static_cast<double>(i + 1);
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return std::min(sum, 1.0);
  }
  double cdf = 0.0;
  for (long i = 0; i < m; i++)
    cdf += poissonPmf(i, lambda);
  return std::max(0.0, 1 - cdf);
}

void motifComparison::colocTest(long universeSize, double ICthreshold, const std::string& clusterName,
                                const std::vector<GeneId>& genesInCluster) {
  // universeSize - total of all genes
  // genesInCluster - genes of this cluster, sorted and unique
  (void)ICthreshold;
  (void)clusterName;

  pval = 1.0;
  genesInClusterWithBothMotifs.clear();
  const long numGenesWithBothMotifs = genesInUniverseWithBothMotifs.size();
  clusterSize = genesInCluster.size();

  if (!numGenesWithBothMotifs || !clusterSize || !universeSize)
    return;

  // Both sorted; clusters are usually far smaller than the pair's gene set.
  auto from = genesInUniverseWithBothMotifs.begin();
  for (GeneId gene : genesInCluster) {
    from = std::lower_bound(from, genesInUniverseWithBothMotifs.end(), gene);
    if (from == genesInUniverseWithBothMotifs.end())
      break;
    if (*from == gene)
      genesInClusterWithBothMotifs.push_back(gene);
  }

  if (genesInClusterWithBothMotifs.empty())
    return;

  pval = hypergeometricTail(static_cast<long>(genesInClusterWithBothMotifs.size()), numGenesWithBothMotifs,
                            clusterSize, universeSize);
}

// Sum the side of the distribution that holds less than the mean: upwards for
// the tail itself, otherwise downwards for its complement. Terms shrink in the
// direction of travel, so the loop stops early and nothing overflows.
double motifComparison::hypergeometricTail(long k, long K, long n, long N) const {
  auto logPmf = [&](long x) {
    return (logf[K] - logf[x] - logf[K - x]) + (logf[N - K] - logf[n - x] - logf[N - K - n + x]) -
           (logf[N] - logf[n] - logf[N - n]);
  };
  double t = 1.0, sum = 1.0;
  if (k * N > K * n) {
    const long top = std::min(n, K);
    for (long x = k; x < top; ++x) {
      t = t * static_cast<double>((K - x) * (n - x)) / static_cast<double>((x + 1) * (N - K - n + x + 1));
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return std::min(1.0, exp(logPmf(k) + log(sum)));
  }
  const long lowest = std::max(0L, n + K - N);
  if (k <= lowest)
    return 1.0;
  for (long x = k - 1; x > lowest; --x) {
    t = t * static_cast<double>(x * (N - K - n + x)) / static_cast<double>((K - x + 1) * (n - x + 1));
    sum += t;
    if (t <= sum * 1e-18)
      break;
  }
  return std::max(0.0, 1 - exp(logPmf(k - 1) + log(sum)));
}

// ln i! with compensated summation, so the table stays accurate for large
// universes.
void motifComparison::buildLogfTable(long universeSize) {
  logf.assign(universeSize + 2, 0.0);
  double sum = 0.0, lost = 0.0;
  for (long i = 1; i < static_cast<long>(logf.size()); i++) {
    const double y = log(static_cast<double>(i)) - lost;
    const double t = sum + y;
    lost = (t - sum) - y;
    sum = t;
    logf[i] = sum;
  }
}
