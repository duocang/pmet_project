#include <dirent.h>
// #include <gperftools/profiler.h>
#include <math.h>
#include <string.h>
#include <sys/types.h>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <numeric>
#include <queue>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <utility>
#include <vector>

#include "Output.hpp"
#include "motif.hpp"
#include "motifComparison.hpp"
#include "utils.hpp"

void exportResultParallel(std::string cluster, std::vector<Output>::iterator beginIt,
                          std::vector<Output>::iterator endIt, std::string outFile, long globalBonferroniFactor,
                          const std::vector<std::string>& motifNamesByIndex,
                          const std::vector<std::string>& geneNamesById) {
  // open results file, pmet results
  std::ofstream outputFile;
  outputFile.open(outFile, std::ios_base::out);
  if (!outputFile.is_open()) {
    // Throw rather than exit(): we run inside a std::thread, and exit() here
    // would skip the joins above us. The thread launcher in main.cpp wraps
    // every export worker in a try/catch and reports which one failed.
    throw std::runtime_error("Error opening results file " + outFile);
  }

  // print sorted, correcgted compoarisons inb this cluster
  for (std::vector<Output>::iterator mc = beginIt; mc != endIt; mc++) {
    outputFile << cluster << '\t'; // cluster name
    mc->printMe(globalBonferroniFactor, outputFile, motifNamesByIndex, geneNamesById);
  }

  outputFile.close();
  if (!outputFile)
    throw std::runtime_error("Error writing results file " + outFile);
}

void writeProgress(const std::string& fname, const std::string& message, float inc) {
  std::ifstream infile;

  float progress = 0.0;
  std::string oldMessage;

  infile.open(fname, std::ifstream::in);
  if (infile.is_open()) {
    infile >> progress >> oldMessage;
    infile.close();
  }
  progress += inc;
  std::ofstream outfile;

  outfile.open(fname, std::ofstream::out);

  if (outfile.is_open()) {
    outfile << progress << "\t" << message << std::endl;
    outfile.close();
  }
}

namespace {
// Calls fn(fields) for every non-blank line of a text file; false if the file
// cannot be read or fn rejects a line.
template <typename Fn> bool forEachRow(const std::string& filename, Fn fn) {
  std::stringstream content;
  if (!fastFileRead(filename, content))
    return false;
  std::string line;
  std::vector<std::string> fields;
  while (std::getline(content, line)) {
    std::istringstream tokens(line);
    fields.clear();
    for (std::string field; tokens >> field;)
      fields.push_back(field);
    if (!fields.empty() && !fn(fields)) {
      std::cerr << "Error: bad line in " << filename << ": " << line << std::endl;
      return false;
    }
  }
  return true;
}

// The whole string as a double; thresholds must not pass through float.
bool toDouble(const std::string& text, double& out) {
  char* end = nullptr;
  out = std::strtod(text.c_str(), &end);
  return end != text.c_str() && !*end && std::isfinite(out);
}
} // namespace

bool loadFiles(const std::string& path, const std::string& genesFile, const std::string& promotersFile,
               const std::string& binThreshFile, const std::string& ICFile, const std::string& fimoDir,
               std::vector<int>& promSizes, std::unordered_map<std::string, double>& topNthreshold,
               std::unordered_map<std::string, std::vector<double>>& ICvalues,
               std::map<std::string, std::vector<GeneId>>& clusters,
               std::unordered_map<std::string, GeneId>& geneNameToId, std::vector<std::string>& geneNamesById,
               std::vector<std::string>& fimoFiles, std::vector<std::map<std::string, std::vector<Output>>>& results) {
  std::cout << "Reading input files..." << std::endl;

  // promoter lengths: "name length". Gene ids follow the byte order of names.
  std::vector<std::pair<std::string, int>> promoterEntries;
  if (!forEachRow(path + promotersFile, [&](const std::vector<std::string>& f) {
        double length = 0;
        if (f.size() < 2 || !toDouble(f[1], length) || length < 1 || length > 1e9 || length != std::floor(length))
          return false;
        promoterEntries.emplace_back(f[0], static_cast<int>(length));
        return true;
      }))
    return false;

  std::sort(promoterEntries.begin(), promoterEntries.end(),
            [](const auto& a, const auto& b) { return a.first < b.first; });

  geneNameToId.clear();
  geneNamesById.clear();
  promSizes.clear();
  geneNameToId.reserve(promoterEntries.size());
  geneNamesById.reserve(promoterEntries.size());
  promSizes.reserve(promoterEntries.size());

  for (const auto& entry : promoterEntries) {
    GeneId geneId = static_cast<GeneId>(geneNamesById.size());
    if (!geneNameToId.emplace(entry.first, geneId).second) {
      std::cerr << "Error: gene listed twice in the promoter lengths file: " << entry.first << std::endl;
      return false;
    }
    geneNamesById.push_back(entry.first);
    promSizes.push_back(entry.second);
  }

  std::cout << "Universe size is " << promSizes.size() << std::endl;

  if (!forEachRow(path + binThreshFile, [&](const std::vector<std::string>& f) {
        double threshold = 0;
        return f.size() >= 2 && toDouble(f[1], threshold) && topNthreshold.emplace(f[0], threshold).second;
      }))
    return false;

  // Information Content: one value per motif position
  if (!forEachRow(path + ICFile, [&](const std::vector<std::string>& f) {
        std::vector<double> values(f.size() - 1);
        for (std::size_t i = 1; i < f.size(); ++i)
          if (!toDouble(f[i], values[i - 1]))
            return false;
        return ICvalues.emplace(f[0], std::move(values)).second;
      }))
    return false;

  // gene clusters: "cluster gene"
  long genesFound = 0;
  if (!forEachRow(genesFile, [&](const std::vector<std::string>& f) {
        if (f.size() < 2 || f[0].find('/') != std::string::npos)
          return false;
        auto geneIt = geneNameToId.find(f[1]);
        if (geneIt == geneNameToId.end()) {
          std::cerr << "Error : Gene ID " << f[1] << " not found in promoter lengths file!" << std::endl;
          return false;
        }
        auto cluster = clusters.emplace(f[0], std::vector<GeneId>());
        if (cluster.second)
          for (auto& perThread : results)
            perThread.emplace(f[0], std::vector<Output>());
        cluster.first->second.push_back(geneIt->second);
        genesFound++;
        return true;
      }))
    return false;

  long uniqueGenesFound = 0;
  // Cluster membership is a set: sort for set_intersection, then discard
  // duplicate input rows before they can inflate the hypergeometric n.
  for (auto& cl : clusters) {
    std::sort(cl.second.begin(), cl.second.end());
    cl.second.erase(std::unique(cl.second.begin(), cl.second.end()), cl.second.end());
    uniqueGenesFound += static_cast<long>(cl.second.size());
  }
  std::cout << "Found " << uniqueGenesFound << " unique gene IDs in " << clusters.size() << " clusters";
  if (uniqueGenesFound != genesFound)
    std::cout << " (ignored " << (genesFound - uniqueGenesFound) << " duplicate rows)";
  std::cout << std::endl;

  // list of fimo files
  std::string searchDir = fimoDir;
  DIR* pDir = opendir(searchDir.c_str());

  if (!pDir) {
    std::cerr << "Error: Cannot find directory " << searchDir << std::endl;
    return false;
  }

  struct dirent* fp;
  bool recognised = true;
  while ((fp = readdir(pDir))) { // exclude "." and ".."
    const std::string name = fp->d_name;
    if (name[0] == '.')
      continue;
    const std::string extension = name.size() > 4 ? name.substr(name.size() - 4) : "";
    if (extension != ".txt" && extension != ".bin") {
      std::cerr << "Error: unexpected file in the fimohits directory: " << name << std::endl;
      recognised = false;
    }
    fimoFiles.push_back(name);
  }

  closedir(pDir);
  if (!recognised)
    return false;

  // sort, excluding .txt part
  std::sort(fimoFiles.begin(), fimoFiles.end(), [](const std::string& a, const std::string& b) {
    const int stem = a.compare(0, a.size() - 4, b, 0, b.size() - 4);
    return stem != 0 ? stem < 0 : a < b;
  });

  return true;
}

bool fastFileRead(const std::string& filename, std::stringstream& results) {
  std::ifstream ifs(filename, std::ifstream::binary);
  if (!ifs) {
    std::cerr << "Error: Cannot open file " << filename << std::endl;
    return false;
  }
  // Streamed rather than sized by seeking, so pipes work too.
  std::string content((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
  if (ifs.bad()) {
    std::cerr << "Error reading file " << filename << std::endl;
    return false;
  }
  if (content.find('\0') != std::string::npos) {
    std::cerr << "Error: NUL byte in " << filename << std::endl;
    return false;
  }
  results.str(content);
  return true;
}

bool validateInputs(const std::vector<int>& promSizes, const std::unordered_map<std::string, double>& topNthreshold,
                    const std::unordered_map<std::string, std::vector<double>>& ICvalues,
                    const std::map<std::string, std::vector<GeneId>>& clusters,
                    const std::vector<std::string> fimoFiles) {
  std::cout << "Validating inputs...";

  if (clusters.empty()) {
    std::cerr << "Error : No gene clusters found!" << std::endl;
    return false;
  }

  if (fimoFiles.empty()) {
    std::cerr << "Error : FIMO files not found!" << std::endl;
    return false;
  }

  if (topNthreshold.empty()) {
    std::cerr << "Error : Binomial threshold values not found!" << std::endl;
    return false;
  }

  if (ICvalues.empty()) {
    std::cerr << "Error : Information Content values not found!" << std::endl;
    return false;
  }

  if (promSizes.empty()) {
    std::cerr << "Error : No promoter sizes found!" << std::endl;
    return false;
  }

  std::cout << "OK";
  std::cout << std::endl;
  return true;
}

void bhCorrection(std::vector<Output>& motifs) {
  // get list of all pvals fo rthis cluster, retaining original index position

  std::vector<std::pair<long, double>> pValues;
  long n = motifs.size();

  pValues.reserve(n);

  for (long i = 0; i < n; i++)
    pValues.push_back(std::make_pair(i, motifs[i].getpValue()));

  // sort descendingie largest p val first
  std::sort(pValues.begin(), pValues.end(),
            [](const std::pair<long, double>& a, const std::pair<long, double>& b) { return a.second > b.second; });

  // now multiply each p value by a factor based on its position in the sorted list
  // n and i are both `long` — without the explicit double cast the division is
  // integer, so for any i < n/2 the multiplier collapses to 1 and BH "correction"
  // is a no-op (adj p == raw p). The fix is just to force floating-point.
  for (long i = 0; i < n; i++) {
    pValues[i].second *= (static_cast<double>(n) / (n - i));
    if (i && pValues[i].second > pValues[i - 1].second)
      pValues[i].second = pValues[i - 1].second;

    motifs[pValues[i].first].setBHCorrection(
        pValues[i].second); // assign corrected value to its original index position before sort
  }
}

std::vector<std::vector<int>> fairDivision(const std::vector<int>& input, const std::vector<long long>& weights,
                                           int numGroups) {
  if (numGroups <= 0)
    return {};

  std::vector<std::vector<int>> resultVector(static_cast<size_t>(numGroups));
  if (input.empty())
    return resultVector;

  struct WeightedMotif {
    int motifIndex;
    long long weight;
  };

  std::vector<WeightedMotif> weightedMotifs;
  weightedMotifs.reserve(input.size());
  for (int motifIndex : input) {
    long long weight = 0;
    if (motifIndex >= 0 && static_cast<size_t>(motifIndex) < weights.size())
      weight = weights[motifIndex];
    weightedMotifs.push_back({motifIndex, weight});
  }

  std::sort(weightedMotifs.begin(), weightedMotifs.end(), [](const WeightedMotif& a, const WeightedMotif& b) {
    if (a.weight == b.weight)
      return a.motifIndex < b.motifIndex;
    return a.weight > b.weight;
  });

  // Min-heap: (current estimated work, group index) — always assign to the lightest group.
  std::priority_queue<std::pair<long long, int>, std::vector<std::pair<long long, int>>,
                      std::greater<std::pair<long long, int>>>
      minHeap;

  for (int i = 0; i < numGroups; ++i)
    minHeap.push({0, i});

  for (const WeightedMotif& motifEntry : weightedMotifs) {
    auto [currentWeight, groupIdx] = minHeap.top();
    minHeap.pop();
    resultVector[groupIdx].push_back(motifEntry.motifIndex);
    minHeap.push({currentWeight + motifEntry.weight, groupIdx});
  }

  return resultVector;
}

int output(std::vector<motif>::iterator blockstart, std::vector<motif>::iterator blockEnd,
           std::vector<motif>::iterator last, const std::map<std::string, std::vector<GeneId>>& clusters,
           motifComparison mComp, std::map<std::string, std::vector<Output>>* results, double ICthreshold,
           const std::vector<int>& promSizes, const std::vector<motif>& allMotifs, long numComplete,
           long totalComparisons, const std::string& outputDirName, bool isPoisson) {
  (void)outputDirName;
  for (std::vector<motif>::iterator motif1 = blockstart; motif1 != blockEnd; ++motif1) {
    const int motif1Index = static_cast<int>(
        std::distance(allMotifs.cbegin(), std::vector<motif>::const_iterator(motif1)));
    for (std::vector<motif>::iterator motif2 = motif1 + 1; motif2 != last; ++motif2) {
      const int motif2Index = static_cast<int>(
          std::distance(allMotifs.cbegin(), std::vector<motif>::const_iterator(motif2)));
      mComp.findIntersectingGenes(*motif1, *motif2, ICthreshold, promSizes,
                                  isPoisson); // sets genesInUniverseWithBothMotifs, used in Coloc Test
      // got shared genes so do test for each cluster
      for (auto& cl : clusters) {
        // std::cout << "                          Gene cluster: " << cl.first << std::endl;
        // std::cout << "                                 mComp: " << mComp.getpValue() << std::endl;
        mComp.colocTest(promSizes.size(), ICthreshold, cl.first, cl.second);
        (*results)[cl.first].push_back(Output(motif1Index, motif2Index, mComp));
      }

      std::cout << "\b\b\b";
      // progress goes from 10 to 90% in this loop
      double progVal = 0.1 + double(0.8 * ++numComplete) / totalComparisons;
      std::cout << std::setw(2) << long(progVal * 100) << "%" << std::endl;
    }
    std::cout << " Perfomed " << numComplete << " of " << totalComparisons << " pair-wise comparisons" << std::endl;
  }
  return 1;
}

/*
    motif pair comparsion, one of motif (from a vector) compares with following motifs

    @motifsIndxVector: a vector of motifs' index
    @*allMotifs: a vector of motifs' name
    @clusters: clusters of genes
    @motifComparison: result of motif's comparsion
    @*results: as it named
    @ICthreshold
    @promSizes
    @numComplete
    @outputDirName
*/
int outputParallel(const std::vector<int>& motifsIndxVector, std::vector<motif>* allMotifs,
                   const std::map<std::string, std::vector<GeneId>>& clusters, motifComparison mComp,
                   std::map<std::string, std::vector<Output>>* results, double ICthreshold,
                   const std::vector<int>& promSizes, long numComplete, long totalComparisons,
                   const std::string& outputDirName, bool isPoisson, int minhashMinIntersection) {
  (void)numComplete;
  (void)totalComparisons;
  (void)outputDirName;
  for (int i : motifsIndxVector) {
    const motif& motif1 = (*allMotifs)[i];
    const long m1Genes = motif1.getNumGenesWithMotif();
    for (int j = i + 1; j < (*allMotifs).size(); j++) {
      const motif& motif2 = (*allMotifs)[j];

      // MinHash prefilter: estimate |genes(motif1) ∩ genes(motif2)| from the
      // sketch. If far below `minhashMinIntersection`, skip the pair entirely
      // — its hypergeometric p-value cannot reach Bonferroni significance, so
      // dropping it does not change which pairs the user acts on.
      if (minhashMinIntersection > 0) {
        int matches = motif1.minhashMatchCount(motif2);
        // Estimated intersection size, conservative: jaccard * (|A| + |B|)
        // (true |A ∪ B| ≤ |A| + |B|, so this overestimates the intersection
        // — i.e. we err on the side of *keeping* pairs).
        long unionUpper = m1Genes + motif2.getNumGenesWithMotif();
        long estIntersect = (long)((double)matches * unionUpper / kMinHashK);
        if (estIntersect < minhashMinIntersection) {
          // Emit a dummy Output per cluster so BH correction still sees the
          // total comparison count; pval = 1.0 means it ranks last and never
          // crosses any threshold.
          mComp.recordSkippedPair();
          for (auto& cl : clusters) {
            mComp.colocTest(promSizes.size(), ICthreshold, cl.first, cl.second);
            (*results)[cl.first].push_back(Output(i, j, mComp));
          }
          continue;
        }
      }

      mComp.findIntersectingGenes(motif1, motif2, ICthreshold, promSizes,
                                  isPoisson); // sets genesInUniverseWithBothMotifs, used in Coloc Test
      // got shared genes so do test for each cluster
      for (auto& cl : clusters) {
        mComp.colocTest(promSizes.size(), ICthreshold, cl.first, cl.second);
        (*results)[cl.first].push_back(Output(i, j, mComp));
        // std::cout   << cl.first << " " << motif1.getMotifName() << " " << motif2.getMotifName()
        //             << " " << mComp.getSharedGenesInCluster().size() << " "  << mComp.getpValue() << std::endl;
      }
    }
  }
  return 1;
}
