//! The hit store: one compact, immutable block per motif.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use pmet_common::format::{Header, Record, HEADER_LEN, MAGIC, RECORD_LEN};

use crate::inputs::Universe;
use crate::text::{self, fields, records, show};
use crate::{parallel, Result};

/// Largest accepted coordinate; the top bit of a packed position is the strand.
const MAX_COORD: u32 = i32::MAX as u32;
pub const MINUS_STRAND: u32 = 1 << 31;

/// Packs a hit start and strand.
#[inline]
pub fn pack(start: u32, minus: bool) -> u32 {
    start | if minus { MINUS_STRAND } else { 0 }
}

pub struct Motif {
    pub name: Vec<u8>,
    pub width: u32,
    pub threshold: f64,
    /// Strands the index scanned: 2, or 1 for a binary index made with `--norc`.
    pub strands: u64,
    /// `ic_prefix[k]` is the sum of the first `k` IC values.
    pub ic_prefix: Vec<f64>,
    /// Bit set over gene ids of the genes with at least one hit.
    pub words: Vec<u64>,
    /// Number of set bits before each word.
    rank: Vec<u32>,
    /// Hits of the `e`-th present gene are `starts[e]..starts[e + 1]`.
    starts: Vec<u32>,
    /// Packed start and strand; within a gene ordered by ascending p-value.
    pub positions: Vec<u32>,
    pub pvalues: Vec<f64>,
}

impl Motif {
    pub fn gene_count(&self) -> usize {
        self.starts.len() - 1
    }

    /// Index among this motif's genes of the gene at `bit` of word `word`,
    /// which must be set.
    #[inline]
    pub fn entry(&self, word: usize, bit: u32) -> usize {
        let below = self.words[word] & ((1u64 << bit) - 1);
        (self.rank[word] + below.count_ones()) as usize
    }

    #[inline]
    pub fn hit_range(&self, entry: usize) -> std::ops::Range<usize> {
        self.starts[entry] as usize..self.starts[entry + 1] as usize
    }
}

#[derive(Clone, Copy)]
struct Hit {
    gene: u32,
    position: u32,
    pvalue: f64,
}

/// The contents of one hit file before the motif tables are attached.
struct HitFile {
    motif: Vec<u8>,
    width: u32,
    single_strand: bool,
    hits: Vec<Hit>,
}

fn check_hit(
    start: u32,
    stop: u32,
    pvalue: f64,
    length: u32,
    width: &mut Option<u32>,
) -> std::result::Result<(), String> {
    if start > MAX_COORD || stop > MAX_COORD {
        return Err("coordinate out of range".into());
    }
    if stop < start {
        return Err(format!("stop {stop} is before start {start}"));
    }
    if start < 1 || stop > length {
        return Err(format!(
            "hit {start}..{stop} lies outside the promoter (length {length})"
        ));
    }
    let w = (stop - start)
        .checked_add(1)
        .ok_or("coordinate out of range")?;
    if *width.get_or_insert(w) != w {
        return Err("hit width differs from earlier hits".into());
    }
    if !(pvalue > 0.0 && pvalue <= 1.0) {
        return Err(format!("p-value {pvalue} is outside (0, 1]"));
    }
    Ok(())
}

fn gene_id(universe: &Universe, name: &[u8]) -> Result<u32> {
    universe
        .id(name)
        .ok_or_else(|| format!("gene '{}' is not in the promoter lengths file", show(name)))
}

fn parse_text(data: &[u8], universe: &Universe) -> Result<HitFile> {
    text::check_text(data)?;
    let mut motif: Option<&[u8]> = None;
    let mut width = None;
    let mut hits = Vec::new();
    let mut last_gene: Option<(&[u8], u32)> = None;
    for (line_no, line) in records(data) {
        let at = |message: String| format!("line {line_no}: {message}");
        let mut columns = [&line[..0]; 7];
        let mut f = fields(line);
        for column in &mut columns {
            *column = f
                .next()
                .ok_or_else(|| at("expected at least 7 columns".into()))?;
        }
        let [name, gene, start, stop, strand, score, pvalue] = columns;
        if *motif.get_or_insert(name) != name {
            return Err(at("more than one motif in the file".into()));
        }
        let gene = match last_gene {
            Some((n, id)) if n == gene => id,
            _ => {
                let id = gene_id(universe, gene).map_err(at)?;
                last_gene = Some((gene, id));
                id
            }
        };
        let number = |field: &[u8], what: &str| {
            text::parse::<u32>(field).ok_or_else(|| at(format!("invalid {what} '{}'", show(field))))
        };
        let start = number(start, "start")?;
        let stop = number(stop, "stop")?;
        let minus = match strand {
            b"+" => false,
            b"-" => true,
            _ => return Err(at(format!("invalid strand '{}'", show(strand)))),
        };
        if text::parse::<f64>(score).is_none() {
            return Err(at(format!("invalid score '{}'", show(score))));
        }
        let pvalue = text::parse::<f64>(pvalue)
            .ok_or_else(|| at(format!("invalid p-value '{}'", show(pvalue))))?;
        check_hit(start, stop, pvalue, universe.lengths[gene as usize], &mut width).map_err(at)?;
        hits.push(Hit {
            gene,
            position: pack(start, minus),
            pvalue,
        });
    }
    match (motif, width) {
        // The text format has no place to say that only one strand was scanned.
        (Some(motif), Some(width)) => Ok(HitFile {
            motif: motif.to_vec(),
            width,
            single_strand: false,
            hits,
        }),
        _ => Err("no hits".into()),
    }
}

fn parse_binary(data: &[u8], universe: &Universe) -> Result<HitFile> {
    let header = Header::decode(data).ok_or("truncated header, or flags of a newer format")?;
    let count = header.hits as usize;
    let pool_len = header.pool_len as usize;
    let name_len = header.name_len as usize;
    let expected = header.file_len();
    if expected != data.len() as u64 {
        return Err(format!(
            "file has {} bytes but its header describes {expected}",
            data.len()
        ));
    }
    if count == 0 {
        return Err("no hits".into());
    }
    let (motif, rest) = data[HEADER_LEN..].split_at(name_len);
    let (pool, body) = rest.split_at(pool_len);
    if motif.is_empty() || motif.contains(&0) {
        return Err("invalid motif name".into());
    }
    if pool.last() != Some(&0) {
        return Err("name pool is not NUL terminated".into());
    }
    let mut width = None;
    let mut hits = Vec::with_capacity(count);
    let mut last_gene: Option<(usize, u32)> = None;
    for (i, record) in body.as_chunks::<RECORD_LEN>().0.iter().enumerate() {
        let at = |message: String| format!("hit {}: {message}", i + 1);
        let record = Record::decode(record);
        let offset = record.name_offset as usize;
        let gene = match last_gene {
            Some((o, id)) if o == offset => id,
            _ => {
                if offset >= pool.len() || (offset > 0 && pool[offset - 1] != 0) {
                    return Err(at("invalid name offset".into()));
                }
                let name = pool[offset..].split(|&b| b == 0).next().unwrap_or(&[]);
                let id = gene_id(universe, name).map_err(at)?;
                last_gene = Some((offset, id));
                id
            }
        };
        let minus = match record.strand {
            b'+' => false,
            b'-' => true,
            _ => return Err(at("invalid strand".into())),
        };
        let Record {
            start,
            stop,
            pvalue,
            ..
        } = record;
        check_hit(start, stop, pvalue, universe.lengths[gene as usize], &mut width).map_err(at)?;
        hits.push(Hit {
            gene,
            position: pack(start, minus),
            pvalue,
        });
    }
    Ok(HitFile {
        motif: motif.to_vec(),
        width: width.ok_or("no hits")?,
        single_strand: header.single_strand,
        hits,
    })
}

fn build_motif(
    file: HitFile,
    genes: usize,
    ic: &HashMap<Vec<u8>, Vec<f64>>,
    thresholds: &HashMap<Vec<u8>, f64>,
) -> Result<Motif> {
    let HitFile {
        motif: name,
        width,
        single_strand,
        mut hits,
    } = file;
    let values = ic
        .get(&name)
        .ok_or_else(|| format!("motif '{}' is missing from the IC file", show(&name)))?;
    if values.len() != width as usize {
        return Err(format!(
            "motif '{}' has width {width} but {} IC values",
            show(&name),
            values.len()
        ));
    }
    let threshold = *thresholds.get(&name).ok_or_else(|| {
        format!(
            "motif '{}' is missing from the binomial thresholds file",
            show(&name)
        )
    })?;
    if hits.len() > u32::MAX as usize {
        return Err("too many hits".into());
    }
    let mut ic_prefix = Vec::with_capacity(values.len() + 1);
    let mut sum = 0.0;
    ic_prefix.push(sum);
    for &v in values {
        sum += v;
        ic_prefix.push(sum);
    }

    // p-values are positive, so their bit patterns order like their values.
    hits.sort_unstable_by_key(|h| (h.gene, h.position));
    if let Some(pair) = hits
        .windows(2)
        .find(|w| (w[0].gene, w[0].position) == (w[1].gene, w[1].position))
    {
        return Err(format!(
            "motif '{}' lists the hit at {} twice",
            show(&name),
            pair[0].position & !MINUS_STRAND
        ));
    }
    hits.sort_unstable_by_key(|h| (h.gene, h.pvalue.to_bits(), h.position));
    let mut words = vec![0u64; genes.div_ceil(64)];
    let mut starts = Vec::new();
    let mut previous = None;
    for (i, h) in hits.iter().enumerate() {
        if previous != Some(h.gene) {
            previous = Some(h.gene);
            words[h.gene as usize / 64] |= 1 << (h.gene % 64);
            starts.push(i as u32);
        }
    }
    starts.push(hits.len() as u32);
    starts.shrink_to_fit();
    let rank = words
        .iter()
        .scan(0, |seen, w| {
            let before = *seen;
            *seen += w.count_ones();
            Some(before)
        })
        .collect();
    Ok(Motif {
        name,
        width,
        threshold,
        strands: if single_strand { 1 } else { 2 },
        ic_prefix,
        words,
        rank,
        starts,
        positions: hits.iter().map(|h| h.position).collect(),
        pvalues: hits.iter().map(|h| h.pvalue).collect(),
    })
}

/// Whether the index looks like a `--norc` scan without saying so: motifs
/// that are not marked as single-strand exist and none of them has a hit on
/// the minus strand.
pub fn forward_only_but_unmarked(motifs: &[Motif]) -> bool {
    let mut unmarked = motifs.iter().filter(|m| m.strands == 2).peekable();
    unmarked.peek().is_some()
        && unmarked.all(|m| m.positions.iter().all(|&p| p & MINUS_STRAND == 0))
}

/// The hit files of a directory in motif index order.
fn list_hit_files(dir: &Path) -> Result<Vec<PathBuf>> {
    let fail = |e: std::io::Error| format!("cannot read directory {}: {e}", dir.display());
    let mut files = Vec::new();
    for entry in fs::read_dir(dir).map_err(fail)? {
        let entry = entry.map_err(fail)?;
        let name = entry.file_name();
        let bytes = name.as_bytes();
        if bytes.starts_with(b".") {
            continue;
        }
        let stem_len = bytes.len().saturating_sub(4);
        if !matches!(&bytes[stem_len..], b".txt" | b".bin") {
            return Err(format!(
                "unexpected file {} (only .txt and .bin are allowed)",
                entry.path().display()
            ));
        }
        files.push((bytes[..stem_len].to_vec(), bytes.to_vec(), entry.path()));
    }
    if files.is_empty() {
        return Err(format!("no hit files in {}", dir.display()));
    }
    files.sort_unstable();
    Ok(files.into_iter().map(|(_, _, path)| path).collect())
}

fn load_one(
    path: &Path,
    universe: &Universe,
    ic: &HashMap<Vec<u8>, Vec<f64>>,
    thresholds: &HashMap<Vec<u8>, f64>,
) -> Result<Motif> {
    // Reading a pipe or device could block forever.
    let meta = fs::metadata(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a regular file", path.display()));
    }
    let data = text::read_file(path)?;
    let parsed = if data.starts_with(MAGIC) {
        parse_binary(&data, universe)
    } else {
        parse_text(&data, universe)
    };
    drop(data);
    parsed
        .and_then(|file| build_motif(file, universe.len(), ic, thresholds))
        .map_err(|e| format!("{}: {e}", path.display()))
}

/// Loads every hit file of `dir` in parallel.
pub fn load(
    dir: &Path,
    threads: usize,
    universe: &Universe,
    ic: &HashMap<Vec<u8>, Vec<f64>>,
    thresholds: &HashMap<Vec<u8>, f64>,
) -> Result<Vec<Motif>> {
    let files = list_hit_files(dir)?;
    let motifs = parallel::map(
        threads,
        files.len(),
        || (),
        |_, i| load_one(&files[i], universe, ic, thresholds),
    )?;
    let mut seen = HashSet::new();
    for (motif, path) in motifs.iter().zip(&files) {
        if !seen.insert(&motif.name[..]) {
            return Err(format!(
                "{}: motif '{}' also appears in another file",
                path.display(),
                show(&motif.name)
            ));
        }
    }
    Ok(motifs)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn universe() -> Universe {
        let lines: String = (0..200).map(|i| format!("g{i:03} 500\n")).collect();
        Universe::parse(lines.as_bytes()).unwrap()
    }

    pub fn motif_from_text(universe: &Universe, text: &str, ic: &[f64], threshold: f64) -> Motif {
        let file = parse_text(text.as_bytes(), universe).unwrap();
        let ic = HashMap::from([(file.motif.clone(), ic.to_vec())]);
        let thresholds = HashMap::from([(file.motif.clone(), threshold)]);
        build_motif(file, universe.len(), &ic, &thresholds).unwrap()
    }

    fn binary(motif: &str, genes: &[&str], hits: &[(usize, u32, u32, u8, f64)]) -> Vec<u8> {
        let mut pool = Vec::new();
        let offsets: Vec<u32> = genes
            .iter()
            .map(|g| {
                let at = pool.len() as u32;
                pool.extend_from_slice(g.as_bytes());
                pool.push(0);
                at
            })
            .collect();
        let mut out = MAGIC.to_vec();
        for v in [hits.len(), pool.len(), motif.len(), 0] {
            out.extend_from_slice(&(v as u32).to_le_bytes());
        }
        out.extend_from_slice(motif.as_bytes());
        out.extend_from_slice(&pool);
        for &(g, start, stop, strand, p) in hits {
            for v in [offsets[g], start, stop] {
                out.extend_from_slice(&v.to_le_bytes());
            }
            out.extend_from_slice(&[strand, 0, 0, 0]);
            out.extend_from_slice(&1.5f64.to_le_bytes());
            out.extend_from_slice(&p.to_le_bytes());
        }
        out
    }

    #[test]
    fn text_and_binary_give_the_same_store() {
        let u = universe();
        let text = "m g070 10 13 + 1.0 1e-3 ACGT\nm g002 5 8 - 2.0 1e-5\nm g070 20 23 - 1 1e-6\n";
        let bin = binary(
            "m",
            &["g070", "g002"],
            &[
                (0, 10, 13, b'+', 1e-3),
                (1, 5, 8, b'-', 1e-5),
                (0, 20, 23, b'-', 1e-6),
            ],
        );
        for file in [
            parse_text(text.as_bytes(), &u).unwrap(),
            parse_binary(&bin, &u).unwrap(),
        ] {
            let ic = HashMap::from([(b"m".to_vec(), vec![1.0, 2.0, 0.5, 0.25])]);
            let t = HashMap::from([(b"m".to_vec(), 0.5)]);
            let m = build_motif(file, u.len(), &ic, &t).unwrap();
            assert_eq!(m.ic_prefix, [0.0, 1.0, 3.0, 3.5, 3.75]);
            assert_eq!(m.words[..2], [1 << 2, 1 << 6]); // genes 2 and 70
            assert_eq!((m.entry(0, 2), m.entry(1, 6)), (0, 1));
            assert_eq!(m.hit_range(1), 1..3);
            assert_eq!(
                m.positions,
                [pack(5, true), pack(20, true), pack(10, false)]
            );
            assert_eq!(m.pvalues, [1e-5, 1e-6, 1e-3]);
        }
    }

    #[test]
    fn the_binary_header_says_how_many_strands_were_scanned() {
        let u = universe();
        let ic = HashMap::from([(b"m".to_vec(), vec![1.0; 4])]);
        let t = HashMap::from([(b"m".to_vec(), 0.5)]);
        let mut bin = binary("m", &["g001"], &[(0, 10, 13, b'+', 1e-3)]);
        let strands = |bin: &[u8]| {
            parse_binary(bin, &u)
                .and_then(|file| build_motif(file, u.len(), &ic, &t))
                .map(|m| m.strands)
        };
        assert_eq!(strands(&bin), Ok(2));
        bin[20] = 1;
        assert_eq!(strands(&bin), Ok(1));
        // Flags this reader does not know could change what the hits mean.
        bin[20] = 2;
        assert!(strands(&bin).is_err());
    }

    #[test]
    fn only_an_unmarked_forward_index_looks_like_norc() {
        let u = universe();
        let forward = || motif_from_text(&u, "m g001 10 13 + 1 1e-3\n", &[1.0; 4], 0.5);
        let both = motif_from_text(&u, "n g001 10 13 - 1 1e-3\n", &[1.0; 4], 0.5);
        assert!(forward_only_but_unmarked(&[forward(), forward()]));
        assert!(!forward_only_but_unmarked(&[forward(), both]));
        // Marked as single-strand: rescored over one strand, nothing to warn about.
        let mut marked = [forward(), forward()];
        marked.iter_mut().for_each(|m| m.strands = 1);
        assert!(!forward_only_but_unmarked(&marked));
    }

    #[test]
    fn rejects_bad_text() {
        let u = universe();
        for bad in [
            "",
            "m g001 1 4 + 1",
            "m gXXX 1 4 + 1 0.1",
            "m g001 x 4 + 1 0.1",
            "m g001 5 4 + 1 0.1",
            "m g001 1 4 . 1 0.1",
            "m g001 1 4 + ? 0.1",
            "m g001 1 4 + 1 0",
            "m g001 1 4 + 1 1.5",
            "m g001 1 4 + 1 nan",
            "m g001 1 4 + 1 0.1\nn g001 1 4 + 1 0.1",
            "m g001 1 4 + 1 0.1\nm g001 1 5 + 1 0.1",
            "m g001 1 4000000000 + 1 0.1",
            "m g001 1 4 + 1 0.1 \0",
            "m g001 0 3 + 1 0.1",
            "m g001 498 501 + 1 0.1",
        ] {
            assert!(parse_text(bad.as_bytes(), &u).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn rejects_a_repeated_hit() {
        let u = universe();
        let build = |text: &str| {
            let file = parse_text(text.as_bytes(), &u).unwrap();
            let ic = HashMap::from([(b"m".to_vec(), vec![1.0; 4])]);
            let t = HashMap::from([(b"m".to_vec(), 0.5)]);
            build_motif(file, u.len(), &ic, &t)
        };
        assert!(build("m g001 1 4 + 1 0.1\nm g002 1 4 + 1 0.1\nm g001 1 4 + 1 0.2").is_err());
        // The other strand at the same start is another site.
        assert!(build("m g001 1 4 + 1 0.1\nm g001 1 4 - 1 0.1").is_ok());
    }

    #[test]
    fn rejects_bad_binary() {
        let u = universe();
        let good = binary("m", &["g001"], &[(0, 1, 4, b'+', 0.1)]);
        assert!(parse_binary(&good, &u).is_ok());
        assert!(parse_binary(&good[..good.len() - 1], &u).is_err());
        assert!(parse_binary(&good[..10], &u).is_err());
        assert!(parse_binary(&binary("m", &["g001"], &[]), &u).is_err());
        assert!(parse_binary(&binary("m", &["zz"], &[(0, 1, 4, b'+', 0.1)]), &u).is_err());
        assert!(parse_binary(&binary("m", &["g001"], &[(0, 1, 4, b'*', 0.1)]), &u).is_err());
        assert!(parse_binary(&binary("m", &["g001"], &[(0, 498, 501, b'+', 0.1)]), &u).is_err());
        let mut bad_offset = good.clone();
        bad_offset[HEADER_LEN + 1 + 5] = 2;
        assert!(parse_binary(&bad_offset, &u).is_err());
        let mut huge = good;
        huge[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_binary(&huge, &u).is_err());
    }
}
