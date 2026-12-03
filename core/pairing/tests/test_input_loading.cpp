// Regression tests for pairing input normalization and strand loading.

#include "test_runner.hpp"
#include "../src/utils.hpp"

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>

namespace {

class TempInput {
public:
  TempInput() {
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    root = std::filesystem::temp_directory_path() / ("pmet_pairing_input_" + std::to_string(stamp));
    std::filesystem::create_directories(root / "fimohits");
    write("promoters.txt", "G1 100\nG2 100\n");
    write("binomial.txt", "M1 0.05\n");
    write("IC.txt", "M1 1 1\n");
  }

  ~TempInput() { std::filesystem::remove_all(root); }

  void write(const std::string& name, const std::string& content) const {
    std::ofstream out(root / name);
    out << content;
  }

  std::string directory() const { return root.string() + "/"; }
  std::string fimoDirectory() const { return (root / "fimohits").string(); }
  std::string file(const std::string& name) const { return (root / name).string(); }

private:
  std::filesystem::path root;
};

#pragma pack(push, 1)
struct BinaryHit {
  std::uint32_t sequenceNameOffset;
  std::uint32_t start;
  std::uint32_t stop;
  std::uint8_t strand;
  std::uint8_t padding[3];
  double score;
  double pValue;
};
#pragma pack(pop)

void writeBinaryFimo(const std::string& filename, char strand) {
  std::ofstream out(filename, std::ios::binary);
  const char magic[8] = {'P', 'M', 'E', 'T', 'B', 'N', '0', '1'};
  const std::string motifName = "M1";
  const char namePool[] = "G1";
  const std::uint32_t hitCount = 1;
  const std::uint32_t namePoolSize = sizeof(namePool);
  const std::uint32_t motifNameLength = static_cast<std::uint32_t>(motifName.size());
  const std::uint32_t reserved = 0;
  const BinaryHit hit = {0, 1, 5, static_cast<std::uint8_t>(strand), {0, 0, 0}, 3.0, 0.002};

  out.write(magic, sizeof(magic));
  out.write(reinterpret_cast<const char*>(&hitCount), sizeof(hitCount));
  out.write(reinterpret_cast<const char*>(&namePoolSize), sizeof(namePoolSize));
  out.write(reinterpret_cast<const char*>(&motifNameLength), sizeof(motifNameLength));
  out.write(reinterpret_cast<const char*>(&reserved), sizeof(reserved));
  out.write(motifName.data(), static_cast<std::streamsize>(motifName.size()));
  out.write(namePool, sizeof(namePool));
  out.write(reinterpret_cast<const char*>(&hit), sizeof(hit));
}

} // namespace

TEST_CASE("loadFiles: cluster genes are a unique sorted set") {
  TempInput input;
  input.write("genes.txt", "salt G2\nsalt G1\nsalt G1\n");

  std::vector<int> promoterSizes;
  std::unordered_map<std::string, double> thresholds;
  std::unordered_map<std::string, std::vector<double>> icValues;
  std::map<std::string, std::vector<GeneId>> clusters;
  std::unordered_map<std::string, GeneId> geneNameToId;
  std::vector<std::string> geneNamesById;
  std::vector<std::string> fimoFiles;
  std::vector<std::map<std::string, std::vector<Output>>> results(1);

  REQUIRE(loadFiles(input.directory(), input.directory() + "genes.txt", "promoters.txt", "binomial.txt", "IC.txt",
                    input.fimoDirectory(), promoterSizes, thresholds, icValues, clusters, geneNameToId,
                    geneNamesById, fimoFiles, results));
  REQUIRE(clusters.at("salt").size() == 2);
  REQUIRE(clusters.at("salt")[0] == geneNameToId.at("G1"));
  REQUIRE(clusters.at("salt")[1] == geneNameToId.at("G2"));
}

TEST_CASE("readFimoFile: text hit retains reverse strand") {
  TempInput input;
  input.write("M1.txt", "M1 G1 1 5 - 3.0 0.001 0.002 AAAAA\n");

  std::unordered_map<std::string, GeneId> genes = {{"G1", 0}};
  std::unordered_map<std::string, std::vector<double>> icValues = {{"M1", {1, 1, 1, 1, 1}}};
  std::unordered_map<std::string, double> thresholds = {{"M1", 0.05}};
  bool missingValues = false;
  motif loaded;

  REQUIRE(loaded.readFimoFile(input.file("M1.txt"), genes, icValues, thresholds, &missingValues));
  REQUIRE(!missingValues);
  REQUIRE(loaded.getInstance(0, 0).getStrand() == '-');
}

TEST_CASE("readFimoFile: binary hit retains reverse strand") {
  TempInput input;
  writeBinaryFimo(input.file("M1.bin"), '-');

  std::unordered_map<std::string, GeneId> genes = {{"G1", 0}};
  std::unordered_map<std::string, std::vector<double>> icValues = {{"M1", {1, 1, 1, 1, 1}}};
  std::unordered_map<std::string, double> thresholds = {{"M1", 0.05}};
  bool missingValues = false;
  motif loaded;

  REQUIRE(loaded.readFimoFile(input.file("M1.bin"), genes, icValues, thresholds, &missingValues));
  REQUIRE(!missingValues);
  REQUIRE(loaded.getInstance(0, 0).getStrand() == '-');
}
