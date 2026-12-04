// pmetindex: PMET homotypic scoring over MEME Suite FIMO text output.
//
// Derived from Paul Brown's 2020 C++ indexer, corrected to follow
// docs/methods/indexing-spec.md sections 5 and 6. It does no scanning: MEME's
// own fimo produces the hits, which makes this the oracle the integrated
// indexers are compared against. Statistics are limited by the precision of the
// numbers fimo prints.
//
//   pmetindex -f <dir of *.txt|*.tsv, or one file> -p <promoter_lengths.txt>
//             -o <outdir> [-k 5] [-n 5000] [--poisson] [--norc]

#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace fs = std::filesystem;

namespace {

struct Hit {
  long start, stop;
  char strand;
  double score, pval;
};

struct Options {
  std::string input, lengths, outdir = ".";
  long k = 5, n = 5000;
  bool poisson = false, norc = false;
};

[[noreturn]] void fail(const std::string& msg) {
  throw std::runtime_error(msg);
}

double round10(double v) {
  if (v == 0)
    return 0;
  const double z = std::pow(10.0, std::ceil(9 - std::log10(std::fabs(v))));
  return std::isinf(z) ? v : std::copysign(std::rint(z * std::fabs(v)) / z, v);
}

double lnChoose(long n, long i) {
  double acc = 0;
  for (long j = 1; j <= i; ++j)
    acc += std::log(static_cast<double>(n - i + j) / j);
  return acc;
}

// P(X >= m), X ~ Binomial(n, p), keeping relative precision in the small tail.
double binomialTail(long m, long n, double p) {
  if (p >= 1)
    return 1;
  if (p <= 0 || m > n)
    return 0;
  auto pmf = [&](long i) { return std::exp(lnChoose(n, i) + i * std::log(p) + (n - i) * std::log1p(-p)); };
  if (m > n * p) {
    double t = pmf(m), sum = t;
    for (long i = m; i < n; ++i) {
      t = t * (static_cast<double>(n - i) / (i + 1)) * (p / (1 - p));
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return std::min(sum, 1.0);
  }
  double cdf = 0;
  for (long i = 0; i < m; ++i)
    cdf += pmf(i);
  return std::max(0.0, 1 - cdf);
}

double poissonTail(long m, double lambda) {
  if (lambda <= 0)
    return 0;
  auto pmf = [&](long i) {
    double acc = 0;
    for (long j = 1; j <= i; ++j)
      acc += std::log(static_cast<double>(j));
    return std::exp(-lambda + i * std::log(lambda) - acc);
  };
  if (m > lambda) {
    double t = pmf(m), sum = t;
    for (long i = m;; ++i) {
      t = t * lambda / (i + 1);
      sum += t;
      if (t <= sum * 1e-18)
        break;
    }
    return std::min(sum, 1.0);
  }
  double cdf = 0;
  for (long i = 0; i < m; ++i)
    cdf += pmf(i);
  return std::max(0.0, 1 - cdf);
}

std::vector<std::string> splitTabs(const std::string& line) {
  std::vector<std::string> out(1);
  for (char c : line) {
    if (c == '\t')
      out.emplace_back();
    else if (c != '\r')
      out.back() += c;
  }
  return out;
}

std::unordered_map<std::string, long> readLengths(const std::string& path) {
  std::ifstream in(path);
  if (!in)
    fail("cannot open " + path);
  std::unordered_map<std::string, long> out;
  std::string line;
  while (std::getline(in, line)) {
    std::istringstream fields(line);
    std::string name;
    long length = 0;
    if (!(fields >> name))
      continue;
    if (!(fields >> length) || length <= 0)
      fail("bad promoter length line: " + line);
    if (!out.emplace(name, length).second)
      fail("duplicate promoter length entry: " + name);
  }
  return out;
}

struct MotifHits {
  long width = 0;
  std::map<std::string, std::vector<Hit>> genes; // name order: deterministic
};

// Reads one FIMO TSV (either `--text` stdout or fimo.tsv), which may hold
// several motifs. Columns are located by header name, so an empty
// motif_alt_id or q-value cannot shift the fields.
void readFimo(const fs::path& path, std::map<std::string, MotifHits>& motifs) {
  std::ifstream in(path);
  if (!in)
    fail("cannot open " + path.string());
  std::string line;
  if (!std::getline(in, line))
    return;
  const std::vector<std::string> header = splitTabs(line);
  auto column = [&](const std::string& name) {
    auto it = std::find(header.begin(), header.end(), name);
    if (it == header.end())
      fail(path.string() + ": no column '" + name + "' in the header");
    return static_cast<size_t>(it - header.begin());
  };
  const size_t cMotif = column("motif_id"), cSeq = column("sequence_name"), cStart = column("start"),
               cStop = column("stop"), cStrand = column("strand"), cScore = column("score"), cP = column("p-value");
  const size_t needed = std::max({cMotif, cSeq, cStart, cStop, cStrand, cScore, cP}) + 1;

  while (std::getline(in, line)) {
    if (line.empty() || line[0] == '#' || line == "\r")
      continue;
    const std::vector<std::string> f = splitTabs(line);
    if (f.size() < needed || (f[cStrand] != "+" && f[cStrand] != "-"))
      fail(path.string() + ": malformed row: " + line);
    Hit h{std::stol(f[cStart]), std::stol(f[cStop]), f[cStrand][0], std::stod(f[cScore]), std::stod(f[cP])};
    if (h.start > h.stop)
      std::swap(h.start, h.stop);
    MotifHits& m = motifs[f[cMotif]];
    const long width = h.stop - h.start + 1;
    if (m.width == 0)
      m.width = width;
    else if (m.width != width)
      fail(path.string() + ": inconsistent motif width for " + f[cMotif]);
    m.genes[f[cSeq]].push_back(h);
  }
}

struct Scored {
  double score;
  std::string gene;
  std::vector<Hit> hits;
};

Scored scoreGene(const std::string& gene, std::vector<Hit> hits, long width, long length, const Options& opt) {
  std::sort(hits.begin(), hits.end(), [](const Hit& a, const Hit& b) {
    if (a.pval != b.pval)
      return a.pval < b.pval;
    if (a.start != b.start)
      return a.start < b.start;
    return a.strand == '+' && b.strand == '-';
  });
  std::vector<Hit> kept;
  for (const Hit& h : hits) {
    const bool clash = std::any_of(kept.begin(), kept.end(),
                                   [&](const Hit& q) { return !(h.stop < q.start || h.start > q.stop); });
    if (!clash) {
      kept.push_back(h);
      if (static_cast<long>(kept.size()) == opt.k)
        break;
    }
  }
  if (length < width)
    fail("gene " + gene + " has hits but is listed as shorter than the motif");
  const long locations = (opt.norc ? 1 : 2) * (length - width + 1);

  double best = 0, logSum = 0;
  size_t bestSize = 0;
  for (size_t i = 0; i < kept.size(); ++i) {
    logSum += std::log(kept[i].pval);
    const long m = static_cast<long>(i) + 1;
    const double gm = round10(std::exp(logSum / m));
    const double tail = round10(opt.poisson ? poissonTail(m, locations * gm) : binomialTail(m, locations, gm));
    if (bestSize == 0 || tail < best) {
      best = tail;
      bestSize = i + 1;
    }
  }
  kept.resize(bestSize);
  return {best, gene, std::move(kept)};
}

void run(const Options& opt) {
  const auto lengths = readLengths(opt.lengths);
  std::vector<fs::path> files;
  if (fs::is_directory(opt.input)) {
    for (const auto& e : fs::directory_iterator(opt.input)) {
      const std::string ext = e.path().extension().string();
      if (ext == ".txt" || ext == ".tsv")
        files.push_back(e.path());
    }
    std::sort(files.begin(), files.end());
  } else {
    files.push_back(opt.input);
  }
  if (files.empty())
    fail("no FIMO files in " + opt.input);

  fs::create_directories(fs::path(opt.outdir) / "fimohits");
  std::ofstream thresholds(fs::path(opt.outdir) / "binomial_thresholds.txt");

  for (const auto& file : files) {
    std::map<std::string, MotifHits> motifs;
    readFimo(file, motifs);
    if (motifs.empty())
      std::cerr << "warning: no hits in " << file << "\n";
    for (const auto& [id, motif] : motifs) {
      std::vector<Scored> scored;
      scored.reserve(motif.genes.size());
      for (const auto& [gene, hits] : motif.genes) {
        auto len = lengths.find(gene);
        if (len == lengths.end())
          fail("gene " + gene + " not found in promoter lengths file");
        scored.push_back(scoreGene(gene, hits, motif.width, len->second, opt));
      }
      std::sort(scored.begin(), scored.end(), [](const Scored& a, const Scored& b) {
        return a.score != b.score ? a.score < b.score : a.gene < b.gene;
      });
      if (static_cast<long>(scored.size()) > opt.n)
        scored.resize(opt.n);

      std::string stem = id;
      for (char& c : stem)
        if (c >= 'a' && c <= 'z')
          c = static_cast<char>(c - 'a' + 'A');
      if (!stem.empty() && stem[0] == '+')
        stem.erase(0, 1);

      const fs::path outPath = fs::path(opt.outdir) / "fimohits" / (stem + ".txt");
      std::FILE* out = std::fopen(outPath.c_str(), "w");
      if (!out)
        fail("cannot write " + outPath.string());
      for (const Scored& s : scored)
        for (const Hit& h : s.hits)
          std::fprintf(out, "%s\t%s\t%ld\t%ld\t%c\t%.10e\t%.10e\n", id.c_str(), s.gene.c_str(), h.start, h.stop,
                       h.strand, h.score, h.pval);
      const bool failed = std::ferror(out) != 0;
      if (std::fclose(out) != 0 || failed)
        fail("error writing " + outPath.string());

      char buf[64];
      std::snprintf(buf, sizeof buf, "%.15e", scored.back().score);
      thresholds << id << '\t' << buf << '\n';
    }
  }
  thresholds.close();
  if (!thresholds)
    fail("error writing binomial_thresholds.txt");
}

} // namespace

int main(int argc, char** argv) {
  Options opt;
  try {
    for (int i = 1; i < argc; ++i) {
      const std::string a = argv[i];
      auto value = [&]() -> std::string {
        if (i + 1 >= argc)
          fail("option " + a + " requires a value");
        return argv[++i];
      };
      auto positive = [&]() {
        const std::string v = value();
        size_t used = 0;
        const long out = std::stol(v, &used);
        if (used != v.size() || out < 1)
          fail("option " + a + " expects a positive integer, got " + v);
        return out;
      };
      if (a == "-f")
        opt.input = value();
      else if (a == "-p")
        opt.lengths = value();
      else if (a == "-o")
        opt.outdir = value();
      else if (a == "-k")
        opt.k = positive();
      else if (a == "-n")
        opt.n = positive();
      else if (a == "--poisson")
        opt.poisson = true;
      else if (a == "--norc")
        opt.norc = true;
      else
        fail("unknown option " + a);
    }
    if (opt.input.empty() || opt.lengths.empty())
      fail("usage: pmetindex -f <fimo dir|file> -p <promoter_lengths.txt> [-o dir] [-k 5] [-n 5000]");
    run(opt);
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << "\n";
    return 1;
  }
  return 0;
}
