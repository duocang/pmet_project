/*
 * pmet.h — shared types of the lean PMET indexer.
 * Behaviour is specified in docs/methods/indexing-spec.md.
 */
#ifndef PMET_INDEXING_LEAN_H
#define PMET_INDEXING_LEAN_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#define PMET_RANGE 1000      /* integer PSSM entries lie in 0..RANGE */
#define PMET_MAX_WIDTH 1000  /* keeps summed scores well inside 31 bits */

/* ---- util.c ------------------------------------------------------------- */

#if defined(__GNUC__)
#define PMET_NORETURN __attribute__((noreturn, format(printf, 1, 2)))
#else
#define PMET_NORETURN
#endif

PMET_NORETURN void die(const char* format, ...);
void* xmalloc(size_t size);
void* xcalloc(size_t count, size_t size);
void* xrealloc(void* ptr, size_t size);
char* xstrndup(const char* text, size_t length);
/* Whole file, NUL-terminated. */
char* read_file(const char* path, size_t* length);
/* Next line of a NUL-terminated buffer, NUL-terminating it in place and
 * dropping a trailing CR; NULL at the end. */
char* next_line(char** cursor);
void make_directories(const char* path);

/* ---- stats.c ------------------------------------------------------------ */

double round10(double v);       /* 10 significant digits */
double round10_meme(double v);  /* the same, with MEME's log10 for hit values */
double binomial_tail(size_t m, size_t n, double p); /* P(X >= m) */
double poisson_tail(size_t m, double lambda);       /* P(X >= m) */

/* ---- motif.c ------------------------------------------------------------ */

typedef struct {
  char* id;     /* as written in the MEME file */
  char* stem;   /* upper-cased, leading '+' removed: output file name */
  int width;
  double nsites;
  double* prob; /* width * 4, order A C G T */
} Motif;

typedef struct {
  Motif* items;
  size_t count;
} MotifSet;

MotifSet read_meme(const char* path);
void read_background(const char* path, bool both_strands, double bg[4]);
void free_motifs(MotifSet* motifs);

/* ---- sequences.c -------------------------------------------------------- */

typedef struct {
  uint32_t begin, end; /* half-open run of unambiguous bases */
} Run;

typedef struct {
  char* name;
  size_t offset;     /* into SequenceSet.kmers */
  size_t length;
  size_t listed;     /* length from the promoter lengths file */
  size_t first_run;
  size_t run_count;
  uint32_t name_rank; /* position in byte order of the names */
} Sequence;

typedef struct {
  Sequence* items;
  size_t count;
  /* One byte per base: the 2-bit codes of that base and the three after it,
   * low bits first. Positions past the end or ambiguous contribute 0; windows
   * covering an ambiguous base are never scanned. */
  uint8_t* kmers;
  Run* runs;
} SequenceSet;

SequenceSet read_sequences(const char* fasta_path, const char* lengths_path);
void free_sequences(SequenceSet* set);

/* ---- pssm.c ------------------------------------------------------------- */

typedef struct {
  int width;
  int blocks;          /* ceil(width / 4) */
  double scale, offset;
  int cutoff;          /* smallest scaled score that is reported */
  int top;             /* width * RANGE, the largest index of the tables */
  uint64_t* table;     /* blocks * 256; forward score low half, reverse high */
  /* indexed by (score - cutoff), for score in cutoff..top */
  double* pval;        /* rounded p-value */
  double* log_pval;
  uint32_t* rank;      /* 0 for the smallest p-value, equal values share */
} Pssm;

Pssm build_pssm(const Motif* motif, const double bg[4], double pseudocount, double thresh);
void free_pssm(Pssm* pssm);

/* ---- index.c ------------------------------------------------------------ */

typedef struct {
  double thresh, pseudocount;
  size_t topk, topn;
  bool both_strands, poisson, text_output;
  const char* outdir;
} Options;

typedef struct {
  uint32_t start; /* 0-based */
  int32_t score;  /* scaled */
  char strand;
} KeptHit;

typedef struct {
  double score; /* promoter score: the best prefix tail probability */
  uint32_t sequence;
  uint32_t first, count; /* into the arena of kept hits */
} Promoter;

typedef struct Workspace Workspace;

Workspace* new_workspace(const SequenceSet* sequences);
void free_workspace(Workspace* ws);

/* Scan one motif over every sequence and write its fimohits file. Returns
 * false when the motif has no hits; otherwise stores its threshold. */
bool index_motif(const Motif* motif, const SequenceSet* sequences, const double bg[4], const Options* options,
                 Workspace* ws, double* threshold);

/* ---- output.c ----------------------------------------------------------- */

void write_motif_hits(const char* outdir, bool text, const Motif* motif, const Pssm* pssm,
                      const SequenceSet* sequences, const Promoter* promoters, size_t count, const KeptHit* hits);
void remove_thresholds(const char* outdir);
void write_thresholds(const char* outdir, const MotifSet* motifs, const double* thresholds, const bool* present);

#endif /* PMET_INDEXING_LEAN_H */
