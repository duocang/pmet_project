export interface SelectionRow {
  cluster: string;
  motif1: string;
  motif2: string;
  motif_pair: string;
  gene_num: number;
  p_adj_bonf: number;
  genes: string[];
}

// Ties are broken by code point order, as Python sorts strings.
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function markDuplicatePairs(results: SelectionRow[]): Set<string> {
  const pairCount: Record<string, number> = {};
  for (const r of results) {
    pairCount[r.motif_pair] = (pairCount[r.motif_pair] || 0) + 1;
  }
  const dups = new Set<string>();
  for (const [pair, count] of Object.entries(pairCount)) {
    if (count > 1) dups.add(pair);
  }
  return dups;
}

// Same rules as scripts/plotting/selection.py, which draws the static PNGs.
// Both are tested against the references in tests/unit/fixtures/heatmap/ —
// change them together.
//
// Algorithm (per cluster):
//   1. Filter pairs by p_adj_bonf <= limit AND gene_num > 5% of the
//      cluster's gene count .
//   2. (optional) drop motif pairs that appear in >1 cluster — the
//      "unique combination" toggle.
//   3. Score every motif by sum( -log10(max(p_adj, 1e-300)) ) across
//      all pairs containing it. The 1e-300 floor protects against
//      BH-adjusted underflow to 0 → -log10(0) = Inf → broken sums.
//   4. Per-cluster quota: floor(max_motifs / n_clusters), with a
//      hard floor of 3 so a crowded plot still shows something for
//      every cluster.
//   5. If the union still exceeds max_motifs, secondary global
//      reshuffle: rank motifs by (n_clusters_present desc, summed
//      score desc), keep the top max_motifs, intersect each
//      cluster's list with the kept set. This is what makes the
//      "All" view's columns line up across clusters.
export function processPmetResult<T extends SelectionRow>(
  raw: T[],
  pAdjLimit: number,
  maxMotifs: number,
  uniqueCombination: boolean,
  /** Genes of each cluster over all its rows, when `raw` holds only some of them. */
  clusterGenes?: Record<string, number> | null
): { filtered: Record<string, T[]>; motifs: Record<string, string[]> } {
  // Count genes per cluster for gene_portion filter
  const genesPerCluster: Record<string, Set<string>> = {};
  for (const r of raw) {
    if (!genesPerCluster[r.cluster]) genesPerCluster[r.cluster] = new Set();
    for (const g of r.genes) genesPerCluster[r.cluster].add(g);
  }

  let filtered = raw.filter((r) => {
    if (r.p_adj_bonf > pAdjLimit) return false;
    const geneLimit = 0.05 * (clusterGenes?.[r.cluster] ?? genesPerCluster[r.cluster]?.size ?? 0);
    if (r.gene_num <= geneLimit) return false;
    return true;
  });

  if (uniqueCombination) {
    const dups = markDuplicatePairs(filtered);
    filtered = filtered.filter((r) => !dups.has(r.motif_pair));
  }

  const splitResult: Record<string, T[]> = {};
  for (const r of filtered) {
    if (!splitResult[r.cluster]) splitResult[r.cluster] = [];
    splitResult[r.cluster].push(r);
  }

  const clusters = Object.keys(splitResult).sort();

  // Per-cluster motif scoring. negLogP is the cluster-local
  // contribution of a single pair to each of its two motifs.
  const scorePerCluster: Record<string, Map<string, number>> = {};
  for (const clu of clusters) {
    const scores = new Map<string, number>();
    for (const r of splitResult[clu]) {
      const negLogP = -Math.log10(Math.max(r.p_adj_bonf, 1e-300));
      scores.set(r.motif1, (scores.get(r.motif1) ?? 0) + negLogP);
      scores.set(r.motif2, (scores.get(r.motif2) ?? 0) + negLogP);
    }
    scorePerCluster[clu] = scores;
  }

  const perClusterCap = Math.max(3, Math.floor(maxMotifs / Math.max(1, clusters.length)));
  const topPerCluster: Record<string, string[]> = {};
  for (const clu of clusters) {
    const sorted = [...scorePerCluster[clu].entries()]
      .sort((a, b) => b[1] - a[1] || byName(a[0], b[0]))
      .slice(0, perClusterCap)
      .map((kv) => kv[0]);
    topPerCluster[clu] = sorted;
  }

  // Secondary trim — only kicks in when clusters share few motifs
  // and the union still exceeds the cap. Motifs hit by more clusters
  // are preferred since they make cross-cluster columns comparable.
  const union = new Set<string>();
  for (const clu of clusters) for (const m of topPerCluster[clu]) union.add(m);
  if (union.size > maxMotifs) {
    type Global = { motif: string; nClu: number; globalScore: number };
    const globalAgg = new Map<string, Global>();
    for (const clu of clusters) {
      for (const [m, score] of scorePerCluster[clu]) {
        if (!union.has(m)) continue;
        const cur = globalAgg.get(m);
        if (cur) {
          cur.nClu += 1;
          cur.globalScore += score;
        } else {
          globalAgg.set(m, { motif: m, nClu: 1, globalScore: score });
        }
      }
    }
    const ranked = [...globalAgg.values()].sort((a, b) => {
      if (b.nClu !== a.nClu) return b.nClu - a.nClu;
      return b.globalScore - a.globalScore || byName(a.motif, b.motif);
    });
    const kept = new Set(ranked.slice(0, maxMotifs).map((g) => g.motif));
    for (const clu of clusters) {
      topPerCluster[clu] = topPerCluster[clu].filter((m) => kept.has(m));
    }
  }

  return { filtered: splitResult, motifs: topPerCluster };
}
