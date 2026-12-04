// motifComparison.hpp — declares the motifComparison class that holds the
// per-pair statistics for a single motif × motif comparison.
// Original 2019 © Paul Brown.

#ifndef motifComparison_hpp
#define motifComparison_hpp

#include <algorithm>
#include <fstream>
#include <string>
#include <utility>
#include <vector>

#include "motif.hpp"

class motifComparison {
  // represents one line in the results file

public:
  double getpValue() const { return pval; };
  long getClusterSize() const { return clusterSize; };
  const std::vector<GeneId>& getSharedGeneIdsInCluster() const { return genesInClusterWithBothMotifs; };
  long getNumSharedGenesInUniverse() const { return genesInUniverseWithBothMotifs.size(); };

  void findIntersectingGenes(const motif& m1, const motif& m2, double ICthreshold, const std::vector<int>& promSizes,
                             bool isPoisson);
  void colocTest(long universeSize, double ICthreshold, const std::string& clusterName,
                 const std::vector<GeneId>& genesInCluster);
  void buildLogfTable(long universeSize);

  // Mark the current comparison as "skipped by prefilter": empty intersection,
  // pval = 1.0. Subsequent colocTest() calls become near no-ops (early-out on
  // numGenesWithBothMotifs == 0) so BH still counts them but they rank last.
  void recordSkippedPair() {
    pval = 1.0;
    clusterSize = 0;
    genesInUniverseWithBothMotifs.clear();
    genesInClusterWithBothMotifs.clear();
  }

  // Pure-math helpers — no `this` used. Public + static so unit tests
  // can call them directly without spinning up a motifComparison
  // instance. Internal callers (geometricBinomialTest below) pick them
  // up the same way.
  // P(X >= m): small tails are summed directly, never as 1 - CDF.
  static double binomialTail(long m, long n, double p);
  static double poissonTail(long m, double lambda);
  static int boundBinomialTail(long m, long n, double p, double limit);
  // 10 significant digits, as indexing rounds its promoter scores.
  static double round10(double v);
  // True if the two instances overlap enough that we should drop them
  // (per-side IC over the overlap region exceeds the threshold). No
  // `this`; reads only the supplied motifs and instances.
  static bool motifInstancesOverlap(const motif& m1, const motif& m2, const motifInstance& m1Instance,
                                    const motifInstance& m2Instance, double ICthreshold);
  // Per-promoter binomial recount: walk the kept hits in p-value order,
  // accumulate the geometric-mean p, and ask binomialTail (or
  // poissonTail when isPoisson) whether any prefix beats the motif's
  // own threshold. Returns true if the lowest-scoring prefix passes.
  // No `this`; pure read of `mt` plus the kept-mask.
  static bool geometricBinomialTest(const std::vector<bool>& motifLocationsToKeep, GeneId gene,
                                    int promoterLength, const motif& mt, bool isPoisson);

  // Test-only: stage the universe-side intersection that
  // findIntersectingGenes() would normally populate, so unit tests
  // can drive colocTest() directly without setting up two whole
  // motifs. The caller's vector is sorted in place inside the
  // setter to match the sorted-range invariant std::set_intersection
  // (used inside colocTest) requires.
  void setUniverseGenesForTest(std::vector<GeneId> ids) {
    std::sort(ids.begin(), ids.end());
    genesInUniverseWithBothMotifs = std::move(ids);
  }

private:
  void reset();
  static bool recountPasses(const HitSpan& hits, const std::vector<bool>& keep, int promoterLength, const motif& mt,
                            bool isPoisson);
  static bool rememberedPass(const motif& mt, std::size_t slot, const std::vector<bool>& keep, int promoterLength,
                             bool isPoisson);
  // P(X >= k) for the hypergeometric table (N, K, n); needs logf up to N.
  double hypergeometricTail(long k, long K, long n, long N) const;

  double pval;
  long clusterSize;

  std::vector<double> logf; // precomputed log factorial table
  std::vector<GeneId> genesInClusterWithBothMotifs;
  std::vector<GeneId> genesInUniverseWithBothMotifs;
  std::vector<bool> keep1, keep2; // scratch, reused across genes
};

#endif /* motifComparison_hpp */
