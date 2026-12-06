//! Per-motif pipeline (scan, score, top-N, write) spread over threads.

use std::cmp::Ordering;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};

use crate::cli::Options;
use crate::error::{Error, Result};
use crate::fasta::Sequences;
use crate::meme::Motif;
use crate::output::{BinaryFile, Hit, HitFile, TextFile};
use crate::pssm::Model;
use crate::scan::{self, Scanner};
use crate::select;
use crate::text;

/// Read-only inputs shared by all workers.
pub struct Inputs {
    pub sequences: Sequences,
    /// Block codes of `sequences.codes`.
    pub kmers: Vec<u16>,
    /// Listed length of every record.
    pub lengths: Vec<u64>,
    /// Position of every record name in byte order.
    pub name_ranks: Vec<u32>,
    pub background: [f64; 4],
}

pub fn name_ranks(sequences: &Sequences) -> Vec<u32> {
    let records = &sequences.records;
    let mut order: Vec<u32> = (0..records.len() as u32).collect();
    order.sort_unstable_by(|&a, &b| records[a as usize].name.cmp(&records[b as usize].name));
    let mut ranks = vec![0; records.len()];
    for (rank, record) in order.into_iter().enumerate() {
        ranks[record as usize] = rank as u32;
    }
    ranks
}

/// A scored sequence that may belong to the top N of the current motif.
#[derive(Clone, Copy)]
struct Candidate {
    score: f64,
    name_rank: u32,
    record: u32,
    /// Range of its best prefix in `Worker::kept`.
    first: usize,
    len: usize,
}

/// Ascending score, then name; scores that are not numbers go last.
fn candidate_order(a: &Candidate, b: &Candidate) -> Ordering {
    a.score
        .partial_cmp(&b.score)
        .unwrap_or_else(|| a.score.is_nan().cmp(&b.score.is_nan()))
        .then(a.name_rank.cmp(&b.name_rank))
}

/// Buffers owned by one thread and reused from motif to motif.
#[derive(Default)]
struct Worker {
    model: Model,
    scanner: Scanner,
    keys: Vec<u64>,
    chosen: Vec<u64>,
    candidates: Vec<Candidate>,
    kept: Vec<u64>,
    hits: Vec<Hit>,
    text: TextFile,
    binary: BinaryFile,
}

impl Worker {
    /// Processes one motif and writes its hit file. Returns the motif's score
    /// threshold, or `None` if it has no hits at all.
    fn motif(
        &mut self,
        motif: &Motif,
        inputs: &Inputs,
        options: &Options,
        directory: &Path,
    ) -> Result<Option<f64>> {
        self.model
            .build(motif, &inputs.background, options.pseudo, options.threshold)
            .map_err(|e| Error::new(format!("motif '{}': {e}", motif.id)))?;
        self.scanner.build(&self.model, options.both_strands);
        self.score_sequences(motif, inputs, options)?;
        if self.candidates.is_empty() {
            return Ok(None);
        }
        if self.candidates.len() > options.top_n {
            // Sequences that score like the last one kept stay too: their names
            // must not decide which of them the index holds.
            let (_, last, _) = self
                .candidates
                .select_nth_unstable_by(options.top_n - 1, candidate_order);
            let cut = last.score;
            self.candidates.retain(|c| c.score <= cut);
        }
        self.candidates.sort_unstable_by(candidate_order);

        let extension = if options.text { "txt" } else { "bin" };
        let path = directory.join(format!("{}.{extension}", motif.file_stem()));
        let file: &mut dyn HitFile = if options.text {
            self.text.start(&motif.id);
            &mut self.text
        } else {
            self.binary.start(!options.both_strands);
            &mut self.binary
        };
        for candidate in &self.candidates {
            let record = &inputs.sequences.records[candidate.record as usize];
            let segments = &inputs.sequences.segments[record.segments.clone()];
            self.hits.clear();
            for &key in &self.kept[candidate.first..candidate.first + candidate.len] {
                let position = scan::key_position(key);
                // The last segment starting at or before the hit contains it.
                let segment = &segments[segments.partition_point(|s| s.start <= position) - 1];
                let at = segment.offset + (position - segment.start) as usize;
                let strand = scan::key_strand(key);
                let sum = self.scanner.window_sum(&inputs.kmers[at..])[strand];
                self.hits.push(Hit {
                    start: position + 1,
                    stop: position + self.model.width as u32,
                    strand: b"+-"[strand],
                    score: self.model.real_score(sum),
                    pvalue: self.model.pvalue(scan::key_rank(key)),
                });
            }
            file.add(&record.name, &self.hits);
        }
        file.finish(&motif.id, &path)?;
        Ok(self.candidates.last().map(|c| c.score))
    }

    fn score_sequences(&mut self, motif: &Motif, inputs: &Inputs, options: &Options) -> Result<()> {
        self.candidates.clear();
        self.kept.clear();
        let width = self.model.width;
        let strands = if options.both_strands { 2 } else { 1 };
        for (index, record) in inputs.sequences.records.iter().enumerate() {
            self.keys.clear();
            self.scanner.scan(
                &self.model,
                &inputs.sequences,
                &inputs.kmers,
                record,
                &mut self.keys,
            );
            if self.keys.is_empty() {
                continue;
            }
            let length = inputs.lengths[index];
            if length < width as u64 {
                return Err(Error::new(format!(
          "sequence '{}' has hits for motif '{}' (width {width}) but its listed length is {length}",
          text::show(&record.name),
          motif.id
        )));
            }
            // Windows over an ambiguous base are never scanned, so they are no
            // sites either. A sequence with a hit has at least one.
            let sites = strands * inputs.sequences.positions(record, length, width as u64);
            select::non_overlapping(&mut self.keys, width, options.top_k, &mut self.chosen);
            let model = &self.model;
            if self
                .chosen
                .iter()
                .any(|&key| model.pvalue(scan::key_rank(key)) == 0.0)
            {
                return Err(Error::new(format!(
                    "sequence '{}': a p-value of motif '{}' underflows to zero; it is too wide to score",
                    text::show(&record.name),
                    motif.id
                )));
            }
            let (score, len) = select::best_prefix(
                self.chosen
                    .iter()
                    .map(|&key| model.ln_pvalue(scan::key_rank(key))),
                sites,
            );
            self.candidates.push(Candidate {
                score,
                name_rank: inputs.name_ranks[index],
                record: index as u32,
                first: self.kept.len(),
                len,
            });
            self.kept.extend_from_slice(&self.chosen[..len]);
        }
        Ok(())
    }
}

/// Runs every motif on `threads` threads. The result holds one entry per motif,
/// in input order, so nothing depends on scheduling.
pub fn run(
    motifs: &[&Motif],
    inputs: &Inputs,
    options: &Options,
    directory: &Path,
    threads: usize,
) -> Result<Vec<Option<f64>>> {
    let next = AtomicUsize::new(0);
    let failed = AtomicBool::new(false);
    let work = || {
        let mut worker = Worker::default();
        let mut done = Vec::new();
        while !failed.load(Relaxed) {
            let index = next.fetch_add(1, Relaxed);
            let Some(motif) = motifs.get(index) else {
                break;
            };
            let result = worker.motif(motif, inputs, options, directory);
            if result.is_err() {
                failed.store(true, Relaxed);
            }
            done.push((index, result));
        }
        done
    };

    let mut results = std::thread::scope(|scope| {
        let mut handles = Vec::new();
        for _ in 1..threads.min(motifs.len()) {
            // If the system refuses more threads, carry on with those that started.
            match std::thread::Builder::new().spawn_scoped(scope, work) {
                Ok(handle) => handles.push(handle),
                Err(_) => break,
            }
        }
        let mut results = work();
        for handle in handles {
            match handle.join() {
                Ok(done) => results.extend(done),
                Err(_) => return Err(Error::new("a worker thread failed")),
            }
        }
        Ok(results)
    })?;

    results.sort_unstable_by_key(|(index, _)| *index);
    results.into_iter().map(|(_, result)| result).collect()
}
