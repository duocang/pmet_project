//! Evaluates every motif pair (spec sections 3, 4 and 6).
//!
//! Pairs are grouped into square tiles of motif blocks so that a worker keeps a
//! small set of motifs in cache; tiles are handed out on demand.

use std::ops::Range;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::hits::Motif;
use crate::inputs::{Clusters, Universe};
use crate::overlap::ConflictTable;
use crate::stats::{self, Hypergeometric};
use crate::text::show;
use crate::{parallel, Result};

const BLOCK: usize = 8;
/// Genes with at most this many hits have their rescoring verdicts memoised:
/// two bits for each of the `2^5` survivor sets fill one 64-bit word.
const CACHED_HITS: usize = 5;

pub struct Settings {
    pub threads: usize,
    pub ic_threshold: f64,
}

#[derive(Clone, Copy)]
struct Tiling {
    motifs: usize,
}

impl Tiling {
    fn blocks(self) -> usize {
        self.motifs.div_ceil(BLOCK)
    }

    fn count(self) -> usize {
        self.blocks() * (self.blocks() + 1) / 2
    }

    fn block(self, b: usize) -> Range<usize> {
        b * BLOCK..((b + 1) * BLOCK).min(self.motifs)
    }

    /// Tile index of the block pair `(a, b)`, `a <= b`.
    fn index(self, a: usize, b: usize) -> usize {
        a * (2 * self.blocks() - a + 1) / 2 + (b - a)
    }

    fn list(self) -> Vec<(usize, usize)> {
        (0..self.blocks())
            .flat_map(|a| (a..self.blocks()).map(move |b| (a, b)))
            .collect()
    }

    /// The motif pairs of one tile, in the order their results are stored.
    fn pairs(self, (a, b): (usize, usize)) -> impl Iterator<Item = (usize, usize)> {
        self.block(a).flat_map(move |i| {
            let js = self.block(b);
            (js.start.max(i + 1)..js.end).map(move |j| (i, j))
        })
    }

    /// Tile and position within it of the pair `(i, j)`, `i < j`.
    fn locate(self, i: usize, j: usize) -> (usize, usize) {
        let (a, b) = (i / BLOCK, j / BLOCK);
        let (x, y) = (i % BLOCK, j % BLOCK);
        let slot = if a < b {
            x * self.block(b).len() + y
        } else {
            let len = self.block(a).len();
            x * (2 * len - x - 1) / 2 + (y - x - 1)
        };
        (self.index(a, b), slot)
    }
}

/// Results of the pairs of one tile. A "row" is a (pair, cluster) combination.
#[derive(Default)]
struct Tile {
    /// Per pair: number of genes kept.
    shared: Vec<u32>,
    /// Per row: raw p-value.
    pvalues: Vec<f64>,
    /// Per row: end of its gene list in `genes`.
    ends: Vec<u32>,
    /// Gene lists: positions inside the cluster, ascending, as LEB128 deltas.
    genes: Vec<u8>,
}

fn push_list(out: &mut Vec<u8>, ascending: &[u32]) {
    let mut previous = 0;
    for &value in ascending {
        let mut delta = value - previous;
        previous = value;
        while delta >= 0x80 {
            out.push(delta as u8 | 0x80);
            delta >>= 7;
        }
        out.push(delta as u8);
    }
}

/// The gene list of one row.
#[derive(Clone, Copy)]
pub struct GeneList<'a>(&'a [u8]);

impl GeneList<'_> {
    pub fn len(self) -> usize {
        self.0.iter().filter(|&&b| b < 0x80).count()
    }

    pub fn for_each(self, mut f: impl FnMut(usize)) {
        let (mut value, mut delta, mut shift) = (0usize, 0usize, 0);
        for &byte in self.0 {
            delta |= usize::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                value += delta;
                f(value);
                delta = 0;
                shift = 0;
            } else {
                shift += 7;
            }
        }
    }
}

pub struct Row<'a> {
    pub shared: u32,
    pub pvalue: f64,
    pub genes: GeneList<'a>,
}

pub struct Results {
    tiling: Tiling,
    clusters: usize,
    tiles: Vec<Tile>,
}

impl Results {
    /// The result of motif pair `(i, j)`, `i < j`, for cluster `c`.
    pub fn row(&self, i: usize, j: usize, c: usize) -> Row<'_> {
        let (tile, slot) = self.tiling.locate(i, j);
        let tile = &self.tiles[tile];
        let r = slot * self.clusters + c;
        let start = if r == 0 { 0 } else { tile.ends[r - 1] };
        Row {
            shared: tile.shared[slot],
            pvalue: tile.pvalues[r],
            genes: GeneList(&tile.genes[start as usize..tile.ends[r] as usize]),
        }
    }
}

#[derive(Default)]
struct Scratch {
    table: ConflictTable,
    /// Per cluster: positions of the kept genes of the current pair.
    found: Vec<Vec<u32>>,
    drop1: Vec<bool>,
    drop2: Vec<bool>,
    survivors: Vec<f64>,
}

struct Engine<'a> {
    universe: &'a Universe,
    clusters: &'a Clusters,
    motifs: &'a [Motif],
    settings: &'a Settings,
    test: Hypergeometric,
    /// Per motif and gene entry: memoised rescoring verdicts.
    verdicts: Vec<Vec<AtomicU64>>,
}

impl Engine<'_> {
    /// Whether the given surviving hits still reach the motif's threshold.
    fn score_passes(
        &self,
        motif: &Motif,
        gene: usize,
        survivors: impl Iterator<Item = f64>,
    ) -> bool {
        let sites = motif.strands * self.universe.positions(gene, motif.width);
        let limit = motif.threshold * (1.0 + 1e-12);
        stats::score_within(survivors, sites, limit)
    }

    /// `score_passes` for the hits of a gene selected by `mask`, memoised.
    fn masked_passes(&self, m: usize, entry: usize, gene: usize, mask: u64) -> bool {
        let motif = &self.motifs[m];
        let pvalues = &motif.pvalues[motif.hit_range(entry)];
        let selected = || {
            pvalues
                .iter()
                .enumerate()
                .filter(move |&(h, _)| mask >> h & 1 == 1)
                .map(|(_, &p)| p)
        };
        if pvalues.len() > CACHED_HITS {
            return self.score_passes(motif, gene, selected());
        }
        // The verdict is a pure function of the key, so racing writers agree.
        let word = &self.verdicts[m][entry];
        let shift = 2 * mask;
        match word.load(Ordering::Relaxed) >> shift & 3 {
            0 => {
                let pass = self.score_passes(motif, gene, selected());
                word.fetch_or((2 | u64::from(pass)) << shift, Ordering::Relaxed);
                pass
            }
            state => state == 3,
        }
    }

    /// Whether a gene with hits of both motifs counts for the pair (spec 3.2).
    #[inline]
    fn keeps(
        &self,
        s: &mut Scratch,
        i: usize,
        ei: usize,
        j: usize,
        ej: usize,
        gene: usize,
    ) -> bool {
        let (a, b) = (&self.motifs[i], &self.motifs[j]);
        let (ra, rb) = (a.hit_range(ei), b.hit_range(ej));
        let (hits_a, hits_b) = (&a.positions[ra], &b.positions[rb]);
        if hits_a.len() > 64 || hits_b.len() > 64 {
            return self.keeps_many(s, i, ei, j, ej, gene);
        }
        let (drop_a, drop_b) = s.table.dropped(hits_a, hits_b);
        if drop_a | drop_b == 0 {
            return true;
        }
        let all = |n: usize| u64::MAX >> (64 - n);
        let left_a = all(hits_a.len()) & !drop_a;
        let left_b = all(hits_b.len()) & !drop_b;
        left_a != 0
            && left_b != 0
            && (drop_a == 0 || self.masked_passes(i, ei, gene, left_a))
            && (drop_b == 0 || self.masked_passes(j, ej, gene, left_b))
    }

    #[cold]
    fn keeps_many(
        &self,
        s: &mut Scratch,
        i: usize,
        ei: usize,
        j: usize,
        ej: usize,
        gene: usize,
    ) -> bool {
        let (a, b) = (&self.motifs[i], &self.motifs[j]);
        let (ra, rb) = (a.hit_range(ei), b.hit_range(ej));
        s.table.dropped_many(
            &a.positions[ra.clone()],
            &b.positions[rb.clone()],
            &mut s.drop1,
            &mut s.drop2,
        );
        let sides = [(a, ra, &s.drop1), (b, rb, &s.drop2)];
        if sides.iter().any(|(_, _, drop)| drop.iter().all(|&d| d)) {
            return false;
        }
        sides.into_iter().all(|(motif, range, drop)| {
            if !drop.contains(&true) {
                return true;
            }
            s.survivors.clear();
            s.survivors.extend(
                motif.pvalues[range]
                    .iter()
                    .zip(drop)
                    .filter(|(_, &d)| !d)
                    .map(|(&p, _)| p),
            );
            self.score_passes(motif, gene, s.survivors.iter().copied())
        })
    }

    /// Collects the kept genes of a pair into `s.found` and returns their number.
    fn pair(&self, s: &mut Scratch, i: usize, j: usize) -> Result<u32> {
        s.found.iter_mut().for_each(Vec::clear);
        let (a, b) = (&self.motifs[i], &self.motifs[j]);
        s.table
            .build(&a.ic_prefix, &b.ic_prefix, self.settings.ic_threshold);
        let widest = a.width.max(b.width);
        let mut shared = 0;
        for (w, (&wa, &wb)) in a.words.iter().zip(&b.words).enumerate() {
            let mut both = wa & wb;
            while both != 0 {
                let bit = both.trailing_zeros();
                both &= both - 1;
                let gene = w * 64 + bit as usize;
                let length = self.universe.lengths[gene];
                if length < widest {
                    let motif = if a.width > length { a } else { b };
                    return Err(format!(
                        "promoter of gene '{}' (length {length}) is shorter than motif '{}' (width {})",
                        show(&self.universe.names[gene]),
                        show(&motif.name),
                        motif.width
                    ));
                }
                // A gene with hits has a place for them: anything else means
                // that the hits and the segment table are not of one index.
                for motif in [a, b] {
                    if self.universe.positions(gene, motif.width) == 0 {
                        return Err(format!(
                            "gene '{}' has hits of motif '{}' (width {}) but no stretch of its sequence is that long",
                            show(&self.universe.names[gene]),
                            show(&motif.name),
                            motif.width
                        ));
                    }
                }
                if self.keeps(s, i, a.entry(w, bit), j, b.entry(w, bit), gene) {
                    shared += 1;
                    for &(cluster, local) in self.clusters.memberships(gene) {
                        s.found[cluster as usize].push(local);
                    }
                }
            }
        }
        Ok(shared)
    }

    fn tile(&self, s: &mut Scratch, tiling: Tiling, blocks: (usize, usize)) -> Result<Tile> {
        let mut out = Tile::default();
        for (i, j) in tiling.pairs(blocks) {
            let shared = self.pair(s, i, j)?;
            out.shared.push(shared);
            for (found, cluster) in s.found.iter().zip(&self.clusters.genes) {
                out.pvalues.push(self.test.upper_tail(
                    found.len() as u64,
                    cluster.len() as u64,
                    u64::from(shared),
                ));
                push_list(&mut out.genes, found);
                let end = u32::try_from(out.genes.len())
                    .map_err(|_| "gene lists exceed the supported size".to_string())?;
                out.ends.push(end);
            }
        }
        out.shared.shrink_to_fit();
        out.pvalues.shrink_to_fit();
        out.ends.shrink_to_fit();
        out.genes.shrink_to_fit();
        Ok(out)
    }
}

pub fn run(
    universe: &Universe,
    clusters: &Clusters,
    motifs: &[Motif],
    settings: &Settings,
) -> Result<Results> {
    let tiling = Tiling {
        motifs: motifs.len(),
    };
    let engine = Engine {
        universe,
        clusters,
        motifs,
        settings,
        test: Hypergeometric::new(universe.len()),
        verdicts: motifs
            .iter()
            .map(|m| (0..m.gene_count()).map(|_| AtomicU64::new(0)).collect())
            .collect(),
    };
    let list = tiling.list();
    let tiles = parallel::map(
        settings.threads,
        tiling.count(),
        || Scratch {
            found: vec![Vec::new(); clusters.len()],
            ..Scratch::default()
        },
        |s, t| engine.tile(s, tiling, list[t]),
    )?;
    Ok(Results {
        tiling,
        clusters: clusters.len(),
        tiles,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hits::tests::{motif_from_text, universe};

    #[test]
    fn tiling_visits_every_pair_once() {
        for motifs in [1, 2, 7, 8, 9, 16, 41] {
            let t = Tiling { motifs };
            let mut seen = Vec::new();
            for (index, blocks) in t.list().into_iter().enumerate() {
                for (slot, (i, j)) in t.pairs(blocks).enumerate() {
                    assert_eq!(t.locate(i, j), (index, slot), "{motifs}: {i} {j}");
                    seen.push((i, j));
                }
            }
            seen.sort_unstable();
            let all: Vec<_> = (0..motifs)
                .flat_map(|i| (i + 1..motifs).map(move |j| (i, j)))
                .collect();
            assert_eq!(seen, all);
        }
    }

    #[test]
    fn gene_lists_round_trip() {
        for list in [
            vec![],
            vec![0],
            vec![0, 1, 127, 128, 300, 100_000, u32::MAX],
        ] {
            let mut bytes = Vec::new();
            push_list(&mut bytes, &list);
            let list_view = GeneList(&bytes);
            let mut back = Vec::new();
            list_view.for_each(|v| back.push(v as u32));
            assert_eq!(back, list);
            assert_eq!(list_view.len(), list.len());
        }
    }

    /// g000: far apart. g001: identical hits, nothing survives. g002: one of two
    /// hits of each motif clashes and the survivors still pass. g003: as g002 but
    /// motif "a" keeps only a weak hit and fails its threshold.
    #[test]
    fn genes_are_kept_dropped_or_rescored() {
        let u = universe();
        let a = motif_from_text(
            &u,
            "a g000 10 13 + 1 1e-6\n\
             a g001 10 13 + 1 1e-6\n\
             a g002 10 13 + 1 1e-6\na g002 100 103 + 1 1e-6\n\
             a g003 10 13 + 1 1e-6\na g003 100 103 + 1 9e-2\n",
            &[2.0; 4],
            0.01,
        );
        let b = motif_from_text(
            &u,
            "b g000 50 53 + 1 1e-6\n\
             b g001 10 13 - 1 1e-6\n\
             b g002 10 13 + 1 1e-6\nb g002 200 203 + 1 1e-6\n\
             b g003 10 13 + 1 1e-6\nb g003 200 203 + 1 1e-6\n",
            &[2.0; 4],
            0.01,
        );
        let clusters = Clusters::parse(b"c g000\nc g001\nc g002\nc g003\nc g004\n", &u).unwrap();
        let motifs = [a, b];
        let settings = Settings {
            threads: 2,
            ic_threshold: 4.0,
        };
        let r = run(&u, &clusters, &motifs, &settings).unwrap();
        let row = r.row(0, 1, 0);
        let mut genes = Vec::new();
        row.genes.for_each(|g| genes.push(g));
        assert_eq!((row.shared, genes), (2, vec![0, 2]));
        assert_eq!(row.pvalue, Hypergeometric::new(200).upper_tail(2, 5, 2));
    }

    /// One hit of "a" clashes and the other, p = 1e-3, scores 0.39 among the 497
    /// sites of one strand and 0.63 among the 994 of both.
    #[test]
    fn a_single_strand_index_counts_one_site_per_position() {
        let u = universe();
        let clusters = Clusters::parse(b"c g000\n", &u).unwrap();
        let settings = Settings {
            threads: 1,
            ic_threshold: 4.0,
        };
        for (strands, shared) in [(1, 1), (2, 0)] {
            let mut a = motif_from_text(
                &u,
                "a g000 10 13 + 1 1e-6\na g000 100 103 + 1 1e-3\n",
                &[2.0; 4],
                0.5,
            );
            a.strands = strands;
            let b = motif_from_text(
                &u,
                "b g000 10 13 + 1 1e-6\nb g000 200 203 + 1 1e-6\n",
                &[2.0; 4],
                0.5,
            );
            let r = run(&u, &clusters, &[a, b], &settings).unwrap();
            assert_eq!(r.row(0, 1, 0).shared, shared, "{strands} strand(s)");
        }
    }

    /// As above with both strands: the surviving hit of "a", p = 1e-3, scores
    /// 0.63 among the 994 sites of a whole promoter of 500, and 0.18 among the
    /// 202 left when its sequence is a hundred stretches of 4 joined by N.
    #[test]
    fn windows_over_ambiguous_bases_are_no_sites() {
        let clusters_of = |u: &Universe| Clusters::parse(b"c g000\n", u).unwrap();
        let settings = Settings {
            threads: 1,
            ic_threshold: 4.0,
        };
        let pieces = format!("g000\t499\t{}\n", vec!["4"; 100].join(","));
        for (segments, shared) in [(pieces.as_str(), 1), ("", 0)] {
            let mut u = universe();
            u.parse_segments(segments.as_bytes()).unwrap();
            let a = motif_from_text(
                &u,
                "a g000 10 13 + 1 1e-6\na g000 100 103 + 1 1e-3\n",
                &[2.0; 4],
                0.5,
            );
            let b = motif_from_text(
                &u,
                "b g000 10 13 + 1 1e-6\nb g000 200 203 + 1 1e-6\n",
                &[2.0; 4],
                0.5,
            );
            let r = run(&u, &clusters_of(&u), &[a, b], &settings).unwrap();
            assert_eq!(r.row(0, 1, 0).shared, shared);
        }
        // Hits on a gene without a stretch as long as the motif: not one index.
        let mut u = universe();
        u.parse_segments(b"g000\t500\t2,2\n").unwrap();
        let a = motif_from_text(&u, "a g000 10 13 + 1 1e-6\n", &[2.0; 4], 0.5);
        let b = motif_from_text(&u, "b g000 50 53 + 1 1e-6\n", &[2.0; 4], 0.5);
        assert!(run(&u, &clusters_of(&u), &[a, b], &settings).is_err());
    }

    /// Nothing may carry over from one cluster to the next: a cluster without a
    /// shared gene reports 1, whatever its neighbour found.
    #[test]
    fn clusters_do_not_influence_each_other() {
        let u = universe();
        let a = motif_from_text(&u, "a g000 10 13 + 1 1e-6\n", &[2.0; 4], 0.01);
        let b = motif_from_text(&u, "b g000 50 53 + 1 1e-6\n", &[2.0; 4], 0.01);
        let motifs = [a, b];
        let settings = Settings {
            threads: 1,
            ic_threshold: 4.0,
        };
        let rows = |clusters: &[u8]| {
            let clusters = Clusters::parse(clusters, &u).unwrap();
            let r = run(&u, &clusters, &motifs, &settings).unwrap();
            (0..clusters.len())
                .map(|c| (r.row(0, 1, c).genes.len(), r.row(0, 1, c).pvalue))
                .collect::<Vec<_>>()
        };
        let both = rows(b"first g000\nsecond g001\n");
        assert_eq!(both[0], rows(b"first g000\n")[0]);
        assert_eq!(both[1], rows(b"second g001\n")[0]);
        assert!(both[0].1 < 1.0);
        assert_eq!(both[1], (0, 1.0));
    }

    #[test]
    fn many_hits_per_gene_take_the_general_path() {
        let u = universe();
        let hits = |name: &str, first: u32| {
            (0..70)
                .map(|h| {
                    format!(
                        "{name} g000 {} {} + 1 1e-6\n",
                        first + 6 * h,
                        first + 6 * h + 3
                    )
                })
                .collect::<String>()
        };
        let a = motif_from_text(&u, &hits("a", 1), &[2.0; 4], 0.5);
        // "b" overlaps exactly one hit of "a".
        let b = motif_from_text(
            &u,
            "b g000 1 4 + 1 1e-6\nb g000 480 483 + 1 1e-6\n",
            &[2.0; 4],
            0.5,
        );
        let clusters = Clusters::parse(b"c g000\n", &u).unwrap();
        let settings = Settings {
            threads: 1,
            ic_threshold: 4.0,
        };
        let r = run(&u, &clusters, &[a, b], &settings).unwrap();
        assert_eq!(r.row(0, 1, 0).shared, 1);
    }

    #[test]
    fn short_promoter_is_an_error() {
        let u = Universe::parse(b"g 3\n").unwrap();
        let a = motif_from_text(&u, "a g 1 4 + 1 0.1", &[1.0; 4], 1.0);
        let b = motif_from_text(&u, "b g 1 2 + 1 0.1", &[1.0; 2], 1.0);
        let clusters = Clusters::parse(b"c g\n", &u).unwrap();
        let settings = Settings {
            threads: 1,
            ic_threshold: 4.0,
        };
        assert!(run(&u, &clusters, &[a, b], &settings).is_err());
    }
}
