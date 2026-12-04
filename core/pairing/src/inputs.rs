//! The per-index tables and the gene list.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use crate::text::{self, fields, records, show};
use crate::Result;

/// All genes with a promoter, numbered by the byte order of their names.
pub struct Universe {
    pub names: Vec<Vec<u8>>,
    pub lengths: Vec<u32>,
    ids: HashMap<Vec<u8>, u32>,
}

impl Universe {
    pub fn load(path: &Path) -> Result<Self> {
        Self::parse(&text::read_file(path)?).map_err(|e| format!("{}: {e}", path.display()))
    }

    pub fn parse(data: &[u8]) -> Result<Self> {
        text::check_text(data)?;
        let mut genes = BTreeMap::new();
        for (line_no, line) in records(data) {
            let mut f = fields(line);
            let (Some(name), Some(length)) = (f.next(), f.next()) else {
                return Err(format!("line {line_no}: expected '<gene> <length>'"));
            };
            let length = text::parse::<u32>(length)
                .filter(|&l| l > 0)
                .ok_or_else(|| format!("line {line_no}: invalid length '{}'", show(length)))?;
            if genes.insert(name, length).is_some() {
                return Err(format!("line {line_no}: duplicate gene '{}'", show(name)));
            }
        }
        if genes.len() > u32::MAX as usize {
            return Err("too many genes".into());
        }
        let names: Vec<Vec<u8>> = genes.keys().map(|n| n.to_vec()).collect();
        let lengths = genes.values().copied().collect();
        let ids = names.iter().cloned().zip(0..).collect();
        Ok(Universe {
            names,
            lengths,
            ids,
        })
    }

    pub fn len(&self) -> usize {
        self.names.len()
    }

    pub fn id(&self, name: &[u8]) -> Option<u32> {
        self.ids.get(name).copied()
    }
}

pub fn load_thresholds(path: &Path) -> Result<HashMap<Vec<u8>, f64>> {
    parse_thresholds(&text::read_file(path)?).map_err(|e| format!("{}: {e}", path.display()))
}

fn parse_thresholds(data: &[u8]) -> Result<HashMap<Vec<u8>, f64>> {
    text::check_text(data)?;
    let mut out = HashMap::new();
    for (line_no, line) in records(data) {
        let mut f = fields(line);
        let (Some(motif), Some(value)) = (f.next(), f.next()) else {
            return Err(format!("line {line_no}: expected '<motif> <threshold>'"));
        };
        let value = text::parse::<f64>(value)
            .filter(|v| !v.is_nan())
            .ok_or_else(|| format!("line {line_no}: invalid threshold '{}'", show(value)))?;
        if out.insert(motif.to_vec(), value).is_some() {
            return Err(format!("line {line_no}: duplicate motif '{}'", show(motif)));
        }
    }
    Ok(out)
}

pub fn load_ic(path: &Path) -> Result<HashMap<Vec<u8>, Vec<f64>>> {
    parse_ic(&text::read_file(path)?).map_err(|e| format!("{}: {e}", path.display()))
}

fn parse_ic(data: &[u8]) -> Result<HashMap<Vec<u8>, Vec<f64>>> {
    text::check_text(data)?;
    let mut out = HashMap::new();
    for (line_no, line) in records(data) {
        let mut f = fields(line);
        let Some(motif) = f.next() else { continue };
        let values = f
            .map(|v| {
                text::parse::<f64>(v)
                    .filter(|x| x.is_finite())
                    .ok_or_else(|| format!("line {line_no}: invalid IC value '{}'", show(v)))
            })
            .collect::<Result<Vec<f64>>>()?;
        if out.insert(motif.to_vec(), values).is_some() {
            return Err(format!("line {line_no}: duplicate motif '{}'", show(motif)));
        }
    }
    Ok(out)
}

/// The gene clusters to test, ordered by the byte order of their names.
pub struct Clusters {
    pub names: Vec<Vec<u8>>,
    /// Gene ids of each cluster, ascending and unique.
    pub genes: Vec<Vec<u32>>,
    /// `member_start[g]..member_start[g + 1]` indexes `members` for gene `g`.
    member_start: Vec<usize>,
    /// (cluster index, position of the gene inside that cluster).
    members: Vec<(u32, u32)>,
}

impl Clusters {
    pub fn load(path: &Path, universe: &Universe) -> Result<Self> {
        Self::parse(&text::read_file(path)?, universe)
            .map_err(|e| format!("{}: {e}", path.display()))
    }

    pub fn parse(data: &[u8], universe: &Universe) -> Result<Self> {
        text::check_text(data)?;
        let mut clusters: BTreeMap<&[u8], BTreeSet<u32>> = BTreeMap::new();
        for (line_no, line) in records(data) {
            let mut f = fields(line);
            let (Some(cluster), Some(gene)) = (f.next(), f.next()) else {
                return Err(format!("line {line_no}: expected '<cluster> <gene>'"));
            };
            if cluster.contains(&b'/') {
                return Err(format!(
                    "line {line_no}: cluster name '{}' contains '/'",
                    show(cluster)
                ));
            }
            let id = universe.id(gene).ok_or_else(|| {
                format!(
                    "line {line_no}: gene '{}' is not in the promoter lengths file",
                    show(gene)
                )
            })?;
            clusters.entry(cluster).or_default().insert(id);
        }
        if clusters.is_empty() {
            return Err("no gene cluster".into());
        }
        let names: Vec<Vec<u8>> = clusters.keys().map(|n| n.to_vec()).collect();
        let genes: Vec<Vec<u32>> = clusters
            .into_values()
            .map(|set| set.into_iter().collect())
            .collect();

        let mut member_start = vec![0usize; universe.len() + 1];
        for &g in genes.iter().flatten() {
            member_start[g as usize + 1] += 1;
        }
        for g in 0..universe.len() {
            member_start[g + 1] += member_start[g];
        }
        let mut next = member_start.clone();
        let mut members = vec![(0, 0); member_start[universe.len()]];
        for (c, cluster) in genes.iter().enumerate() {
            for (local, &g) in cluster.iter().enumerate() {
                members[next[g as usize]] = (c as u32, local as u32);
                next[g as usize] += 1;
            }
        }
        Ok(Clusters {
            names,
            genes,
            member_start,
            members,
        })
    }

    pub fn len(&self) -> usize {
        self.names.len()
    }

    #[inline]
    pub fn memberships(&self, gene: usize) -> &[(u32, u32)] {
        &self.members[self.member_start[gene]..self.member_start[gene + 1]]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn genes_are_numbered_by_name() {
        let u = Universe::parse(b"b 10\na 20 extra\nB 5\n").unwrap();
        assert_eq!(u.names, [b"B".to_vec(), b"a".to_vec(), b"b".to_vec()]);
        assert_eq!(u.lengths, [5, 20, 10]);
        assert_eq!(u.id(b"b"), Some(2));
    }

    #[test]
    fn rejects_bad_tables() {
        for bad in [&b"a"[..], b"a 0", b"a -3", b"a 1.5", b"a 1\na 1"] {
            assert!(Universe::parse(bad).is_err(), "{}", show(bad));
        }
        assert!(parse_thresholds(b"m x").is_err());
        assert!(parse_thresholds(b"m 1\nm 2").is_err());
        assert!(parse_ic(b"m 1 z").is_err());
        assert!(Universe::parse(b"a 1 \0\n").is_err());
        assert!(parse_thresholds(b"m 1 \0").is_err());
        assert!(parse_ic(b"m 1\n\0").is_err());
        assert!(parse_ic(b"m 1\n\nm 2").is_err());
        // Thresholds keep double precision.
        let t = parse_thresholds(b"m 0.011265428144970").unwrap();
        assert_eq!(t[&b"m"[..].to_vec()], 0.011265428144970_f64);
    }

    #[test]
    fn clusters_are_sorted_and_unique() {
        let u = Universe::parse(b"g1 9\ng2 9\ng3 9\n").unwrap();
        let c = Clusters::parse(b"z g3\na g2\nz g1\nz g3\na g3\n", &u).unwrap();
        assert_eq!(c.names, [b"a".to_vec(), b"z".to_vec()]);
        assert_eq!(c.genes, [vec![1, 2], vec![0, 2]]);
        assert_eq!(c.memberships(2), [(0, 1), (1, 1)]);
        for bad in [&b""[..], b"a", b"a gX", b"a/b g1"] {
            assert!(Clusters::parse(bad, &u).is_err(), "{}", show(bad));
        }
    }
}
