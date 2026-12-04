// motif.hpp — declares the motif and motifInstance classes used during pairing.
// Original 2019 © Paul Brown.

#ifndef motif_hpp
#define motif_hpp

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <map>
#include <string>
#include <unordered_map>
#include <vector>

using GeneId = int;

// MinHash sketch width. With K=128, the standard error of the Jaccard estimate
// is ~1/sqrt(K) = ~9%; for the prefilter we just want "is the intersection
// surely tiny?", which is well within MinHash's strength even at modest K.
constexpr int kMinHashK = 128;

class motifInstance {
  // Represents one row of a fimohits file (text or binary).
public:
  motifInstance(int start, int end, double /*score*/, double hitPValue, char hitStrand = '+')
      : startPos(start), endPos(end), pVal(hitPValue), strand(hitStrand) {};
  int getStartPos() const { return startPos; };
  int getEndPos() const { return endPos; };
  double getPValue() const { return pVal; }; // used for geometric mean
  char getStrand() const { return strand; };

private:
  int startPos;
  int endPos;
  double pVal;
  char strand;
};

bool sortHits(const motifInstance& a, const motifInstance& b);

// The hits of one motif in one gene, in the order the recount walks them
// (ascending p-value for loaded files).
struct HitSpan {
  const motifInstance* data;
  std::size_t count;
};

class motif {
  // represents the content of 1 fimo file

public:
  bool readFimoFile(const std::string filename, const std::unordered_map<std::string, GeneId>& geneNameToId,
                    std::unordered_map<std::string, std::vector<double>>& ICvalues,
                    std::unordered_map<std::string, double>& topNthreshold, bool* missingValues);
  bool readBinaryFimoFile(const std::string& filename, const std::unordered_map<std::string, GeneId>& geneNameToId,
                          std::unordered_map<std::string, std::vector<double>>& ICvalues,
                          std::unordered_map<std::string, double>& topNthreshold, bool* missingValues);
  void setMotifName(const std::string& motif);
  std::string getMotifName() const;
  void setThreshold(double thresh);
  double getThreshold() const;
  void getListofGenes(std::vector<GeneId>& genes) const;
  const std::vector<GeneId>& getSortedGeneIDs() const;
  double getForwardICScore(int overlapLength) const;
  double getReverseICScore(int overlapLength) const;
  int getLength() const;
  long getNumGenesWithMotif() const;
  long getTotalInstances() const;

  long getNumInstances(GeneId geneID) const;

  const motifInstance& getInstance(GeneId gene, long idx) const;
  HitSpan hitsFor(GeneId gene) const; // empty span if the gene has no hit

  // Gene membership as a bit set (bit g of word g / 64). A gene's position in
  // getSortedGeneIDs(), its "slot", is the number of set bits before it.
  const std::vector<std::uint64_t>& geneBits() const { return bits; }
  std::size_t slotAt(std::size_t word, std::uint64_t bit) const {
    return wordRank[word] + static_cast<std::size_t>(__builtin_popcountll(bits[word] & (bit - 1)));
  }
  HitSpan hitsAt(std::size_t slot) const { return {hits.data() + offsets[slot], offsets[slot + 1] - offsets[slot]}; }

  // Remembered recount verdicts. Whether the hits of `mask` still reach the
  // threshold depends on this motif and gene only, and many partners drop the
  // same hits. Two bits per subset, so genes with up to five hits fit a word;
  // +1 pass, -1 fail, 0 unknown. Safe to call from any thread: a race only
  // computes the same verdict twice.
  int recalledRecount(std::size_t slot, unsigned mask, bool poisson) const {
    const std::uint64_t word = __atomic_load_n(&memo[poisson][slot], __ATOMIC_RELAXED);
    const unsigned two = static_cast<unsigned>(word >> (2 * mask)) & 3u;
    return two == 1 ? 1 : two == 2 ? -1 : 0;
  }
  void rememberRecount(std::size_t slot, unsigned mask, bool poisson, bool passed) const {
    __atomic_fetch_or(&memo[poisson][slot], std::uint64_t{passed ? 1u : 2u} << (2 * mask), __ATOMIC_RELAXED);
  }

  // Build the MinHash sketch over `sortedGeneIDs`. Call once after the gene
  // set is finalized.
  void buildMinHashSketch();
  const std::array<std::uint64_t, kMinHashK>& getMinHashSketch() const { return minhash; }

  // Number of MinHash slots that match between *this* and `other`. The
  // estimated Jaccard similarity is `count / kMinHashK`. Cheap (~kMinHashK
  // comparisons), independent of the gene-set sizes, so safe to call once
  // per pair.
  int minhashMatchCount(const motif& other) const;

  // Test-only factory: build a motif populated only with the IC vector
  // (which seeds motifLength + ICPrefixSum). Avoids the file-loading
  // path so unit tests can exercise the IC-overlap math without
  // crafting a fimohits file. Production code never calls this.
  static motif makeForTest(const std::string& name, const std::vector<double>& ic);
  // Test-only: same as makeForTest plus a sorted gene-id vector and an
  // immediately-built MinHash sketch. Used by sketch / Jaccard tests.
  static motif makeForTestWithGenes(const std::string& name, const std::vector<double>& ic,
                                    const std::vector<GeneId>& geneIds);
  // Test-only: append one motifInstance under the given gene. Lets
  // tests that exercise per-gene logic (geometricBinomialTest, etc.)
  // assemble a motif's hit list without going through fimohits I/O.
  void addInstanceForTest(GeneId gene, const motifInstance& inst);

private:
  struct Row {
    GeneId gene;
    motifInstance hit;
  };

  // Shared post-load step for both readers: group the rows by gene, build the
  // lookup structures and the MinHash sketch.
  void assemble(std::vector<Row>& rows);
  static void sortRows(std::vector<Row>& rows);
  void indexGenes(); // bits and wordRank from sortedGeneIDs
  // Check one hit and remember the motif width; false (with a message) if bad.
  bool acceptHit(const std::string& filename, long start, long stop, char strand, double pValue);

  // Shared metadata lookup for both readers: given the parsed motifName and
  // motifLength, look up IC values and the binomial threshold from the
  // global maps, validate IC length, and build ICPrefixSum. Sets
  // *missingValues if IC or threshold is absent / mis-sized. Filename is
  // only used for context in error messages.
  void lookupICAndThreshold(const std::string& filename, std::unordered_map<std::string, std::vector<double>>& ICvalues,
                            std::unordered_map<std::string, double>& topNthreshold, bool* missingValues);

  std::string motifName;
  int motifLength = 0;
  std::vector<double> IC;
  std::vector<double> ICPrefixSum; // prefix sum for O(1) range IC queries
  double binomialThreshold = 0;
  long totalInstances = 0;

  // Compressed rows: the hits of sortedGeneIDs[slot] are
  // hits[offsets[slot], offsets[slot + 1]).
  std::vector<GeneId> sortedGeneIDs;
  std::vector<std::size_t> offsets{0};
  std::vector<motifInstance> hits;
  std::vector<std::uint64_t> bits;
  std::vector<std::uint32_t> wordRank;
  mutable std::vector<std::uint64_t> memo[2]; // per slot; binomial, Poisson

  // MinHash sketch over `sortedGeneIDs`. Filled by buildMinHashSketch().
  std::array<std::uint64_t, kMinHashK> minhash{};
};

#endif /* motif_hpp */
