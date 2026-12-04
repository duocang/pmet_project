/* Scan, per-promoter scoring and top-N for one motif. Spec sections 4-6. */
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "pmet.h"

/* Ordering key of a candidate hit: p-value rank, then start, then strand. */
typedef struct {
  uint64_t key;
  int32_t score;
} Candidate;

typedef struct {
  double score;
  uint32_t name_rank;
  uint32_t index; /* into Workspace.promoters */
} Order;

struct Workspace {
  Candidate* candidates;
  size_t candidate_count, candidate_capacity;
  KeptHit* kept;
  size_t kept_count, kept_capacity;
  Promoter* promoters;
  Promoter* selected;
  Order* order;
};

Workspace* new_workspace(const SequenceSet* sequences) {
  Workspace* ws = xcalloc(1, sizeof(*ws));
  ws->promoters = xmalloc(sequences->count * sizeof(Promoter));
  ws->selected = xmalloc(sequences->count * sizeof(Promoter));
  ws->order = xmalloc(sequences->count * sizeof(Order));
  return ws;
}

void free_workspace(Workspace* ws) {
  if (!ws)
    return;
  free(ws->candidates);
  free(ws->kept);
  free(ws->promoters);
  free(ws->selected);
  free(ws->order);
  free(ws);
}

static void add_candidate(Workspace* ws, const Pssm* pssm, int32_t score, size_t start, unsigned strand) {
  if (ws->candidate_count == ws->candidate_capacity) {
    ws->candidate_capacity = ws->candidate_capacity ? ws->candidate_capacity * 2 : 1024;
    ws->candidates = xrealloc(ws->candidates, ws->candidate_capacity * sizeof(Candidate));
  }
  Candidate* c = &ws->candidates[ws->candidate_count++];
  c->score = score;
  c->key = ((uint64_t)pssm->rank[score - pssm->cutoff] << 32) | ((uint64_t)start << 1) | strand;
}

/* Both strands come out of one 64-bit sum. Adding `bias` to each half sets its
 * top bit exactly when that half has reached the cutoff, so the common case
 * (no hit) is a single test. Summed scores stay far below 2^31. */
#define SCAN_RUN(SUM)                                                               \
  for (size_t p = run.begin; p + width <= run.end; p++) {                           \
    const uint8_t* k = kmers + p;                                                   \
    const uint64_t sum = (SUM);                                                     \
    const uint64_t flags = (sum + bias) & mask;                                     \
    if (flags) {                                                                    \
      if (flags & 0x80000000u)                                                      \
        add_candidate(ws, pssm, (int32_t)(uint32_t)sum, p, 0);                      \
      if (flags >> 32)                                                              \
        add_candidate(ws, pssm, (int32_t)(sum >> 32), p, 1);                        \
    }                                                                               \
  }

static uint64_t sum_blocks(const uint64_t* table, const uint8_t* k, int blocks) {
  uint64_t sum = 0;
  for (int b = 0; b < blocks; b++)
    sum += table[b * 256 + k[4 * b]];
  return sum;
}

static void scan_sequence(const Pssm* pssm, const SequenceSet* set, const Sequence* s, bool both_strands,
                          Workspace* ws) {
  ws->candidate_count = 0;
  if (pssm->cutoff > pssm->top)
    return;
  const size_t width = (size_t)pssm->width;
  const uint8_t* kmers = set->kmers + s->offset;
  const uint64_t* t = pssm->table;
  const uint64_t half = 0x80000000u - (uint64_t)pssm->cutoff;
  const uint64_t bias = half | (half << 32);
  const uint64_t mask = both_strands ? 0x8000000080000000u : 0x80000000u;

  for (size_t r = 0; r < s->run_count; r++) {
    const Run run = set->runs[s->first_run + r];
    switch (pssm->blocks) { /* unrolled for the common motif widths */
    case 1:
      SCAN_RUN(t[k[0]]);
      break;
    case 2:
      SCAN_RUN(t[k[0]] + t[256 + k[4]]);
      break;
    case 3:
      SCAN_RUN(t[k[0]] + t[256 + k[4]] + t[512 + k[8]]);
      break;
    case 4:
      SCAN_RUN(t[k[0]] + t[256 + k[4]] + t[512 + k[8]] + t[768 + k[12]]);
      break;
    case 5:
      SCAN_RUN(t[k[0]] + t[256 + k[4]] + t[512 + k[8]] + t[768 + k[12]] + t[1024 + k[16]]);
      break;
    default:
      SCAN_RUN(sum_blocks(t, k, pssm->blocks));
      break;
    }
  }
}

/* Greedy non-overlapping selection of up to topk candidates in key order. All
 * hits share one width, so two overlap when their starts are closer than it.
 * Repeated minimum search beats sorting because topk is small. */
static size_t keep_hits(const Pssm* pssm, size_t topk, Workspace* ws) {
  Candidate* c = ws->candidates;
  size_t n = ws->candidate_count, kept = 0;
  const uint32_t width = (uint32_t)pssm->width;
  while (n && kept < topk) {
    size_t best = 0;
    for (size_t i = 1; i < n; i++)
      if (c[i].key < c[best].key)
        best = i;
    const uint32_t start = (uint32_t)c[best].key >> 1;
    if (ws->kept_count == ws->kept_capacity) {
      ws->kept_capacity = ws->kept_capacity ? ws->kept_capacity * 2 : 4096;
      ws->kept = xrealloc(ws->kept, ws->kept_capacity * sizeof(KeptHit));
    }
    ws->kept[ws->kept_count++] = (KeptHit){start, c[best].score, (c[best].key & 1) ? '-' : '+'};
    kept++;
    size_t left = 0;
    for (size_t i = 0; i < n; i++) {
      const uint32_t other = (uint32_t)c[i].key >> 1;
      const uint32_t gap = other > start ? other - start : start - other;
      if (gap >= width)
        c[left++] = c[i];
    }
    n = left;
  }
  return kept;
}

/* The prefix of the kept hits whose count is most surprising. */
static void score_prefixes(const Pssm* pssm, const Sequence* s, const Options* options, const KeptHit* hits,
                           size_t count, double* score, size_t* best_count) {
  if (s->listed < (size_t)pssm->width)
    die("sequence %s has hits but is listed as shorter (%zu) than the motif (%d)", s->name, s->listed, pssm->width);
  const size_t locations = (options->both_strands ? 2 : 1) * (s->listed - (size_t)pssm->width + 1);
  double log_sum = 0, best = 0;
  size_t best_m = 0;
  for (size_t m = 1; m <= count; m++) {
    if (pssm->pval[hits[m - 1].score - pssm->cutoff] == 0)
      die("sequence %s: a p-value underflows to zero; the motif is too wide to score", s->name);
    log_sum += pssm->log_pval[hits[m - 1].score - pssm->cutoff];
    const double gm = round10(exp(log_sum / (double)m));
    const double tail = round10(options->poisson ? poisson_tail(m, (double)locations * gm)
                                                 : binomial_tail(m, locations, gm));
    if (best_m == 0 || tail < best) {
      best = tail;
      best_m = m;
    }
  }
  *score = best;
  *best_count = best_m;
}

static int compare_order(const void* lhs, const void* rhs) {
  const Order* a = lhs;
  const Order* b = rhs;
  if (a->score != b->score)
    return a->score < b->score ? -1 : 1;
  return a->name_rank < b->name_rank ? -1 : (a->name_rank > b->name_rank);
}

bool index_motif(const Motif* motif, const SequenceSet* sequences, const double bg[4], const Options* options,
                 Workspace* ws, double* threshold) {
  Pssm pssm = build_pssm(motif, bg, options->pseudocount, options->thresh);
  ws->kept_count = 0;
  size_t found = 0;

  for (size_t i = 0; i < sequences->count; i++) {
    const Sequence* s = &sequences->items[i];
    scan_sequence(&pssm, sequences, s, options->both_strands, ws);
    if (!ws->candidate_count)
      continue;
    const size_t first = ws->kept_count;
    const size_t kept = keep_hits(&pssm, options->topk, ws);
    double score = 0;
    size_t best = 0;
    score_prefixes(&pssm, s, options, ws->kept + first, kept, &score, &best);
    ws->kept_count = first + best;
    if (ws->kept_count > UINT32_MAX)
      die("motif %s: too many hits", motif->id);
    ws->promoters[found] = (Promoter){score, (uint32_t)i, (uint32_t)first, (uint32_t)best};
    ws->order[found] = (Order){score, s->name_rank, (uint32_t)found};
    found++;
  }

  if (found) {
    qsort(ws->order, found, sizeof(Order), compare_order);
    const size_t n = found < options->topn ? found : options->topn;
    for (size_t i = 0; i < n; i++)
      ws->selected[i] = ws->promoters[ws->order[i].index];
    write_motif_hits(options->outdir, options->text_output, motif, &pssm, sequences, ws->selected, n, ws->kept);
    *threshold = ws->selected[n - 1].score;
  }
  free_pssm(&pssm);
  return found != 0;
}
