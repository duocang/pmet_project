/* Integer PSSM, its exact score distribution under the background, and the
 * lookup tables the scanner uses. Spec section 3. */
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "pmet.h"

static int nint(double v) {
  return v >= 0 ? (int)(v + 0.5) : (int)(v - 0.5);
}

static int* scaled_scores(const Motif* motif, const double bg[4], double pseudocount, double* scale, double* offset) {
  const int w = motif->width;
  double* log_odds = xmalloc((size_t)w * 4 * sizeof(double));
  double lo = INFINITY, hi = -INFINITY;
  for (int i = 0; i < w; i++) {
    double row[4];
    memcpy(row, motif->prob + i * 4, sizeof(row));
    const double total = row[0] + row[1] + row[2] + row[3];
    if (fabs(total - 1.0) > 1e-5)
      for (int a = 0; a < 4; a++)
        row[a] /= total;
    for (int a = 0; a < 4; a++) {
      const double q = (row[a] * motif->nsites + pseudocount * bg[a]) / (motif->nsites + pseudocount);
      const double ratio = q / bg[a];
      /* 1.44269504 is MEME's log2 constant; kept for identical scores. */
      const double x = ratio > 0 ? log(ratio) * 1.44269504 : 1e-300;
      log_odds[i * 4 + a] = x;
      lo = x < lo ? x : lo;
      hi = x > hi ? x : hi;
    }
  }
  if (hi == lo)
    lo = hi - 1;
  *offset = floor(lo);
  *scale = floor(PMET_RANGE / (hi - *offset));
  if (!(*scale >= 1 && isfinite(*scale)))
    die("motif %s: log-odds range too wide to scale (check the matrix and pseudocount)", motif->id);
  int* scores = xmalloc((size_t)w * 4 * sizeof(int));
  for (int i = 0; i < w * 4; i++) {
    scores[i] = nint((log_odds[i] - *offset) * *scale);
    if (scores[i] < 0 || scores[i] > PMET_RANGE)
      die("motif %s: scaled score out of range (extreme matrix or background)", motif->id);
  }
  free(log_odds);
  return scores;
}

/* pv[s] = P(score >= s) for s in 0..w*RANGE. */
static double* tail_table(const int* scores, int w, const double bg[4]) {
  const size_t size = (size_t)w * PMET_RANGE + 1;
  double* now = xcalloc(size, sizeof(double));
  double* before = xcalloc(size, sizeof(double));
  now[0] = 1;
  size_t top = 0; /* largest reachable index so far */
  for (int i = 0; i < w; i++) {
    double* swap = before;
    before = now;
    now = swap;
    memset(now, 0, (top + PMET_RANGE + 1) * sizeof(double));
    for (int a = 0; a < 4; a++) {
      const int s = scores[i * 4 + a];
      for (size_t k = 0; k <= top; k++)
        if (before[k] != 0)
          now[k + (size_t)s] += before[k] * bg[a];
    }
    top += PMET_RANGE;
  }
  for (size_t k = size - 1; k-- > 0;) {
    const double p = now[k] + now[k + 1];
    now[k] = p < 1.0 ? p : 1.0;
  }
  free(before);
  return now;
}

Pssm build_pssm(const Motif* motif, const double bg[4], double pseudocount, double thresh) {
  Pssm pssm = {0};
  const int w = motif->width;
  pssm.width = w;
  pssm.blocks = (w + 3) / 4;
  pssm.top = w * PMET_RANGE;
  int* scores = scaled_scores(motif, bg, pseudocount, &pssm.scale, &pssm.offset);
  double* pv = tail_table(scores, w, bg);

  /* pv never increases with the score, so the passing scores are a suffix. */
  int low = 0, high = pssm.top + 1;
  while (low < high) {
    const int mid = low + (high - low) / 2;
    if (round10_meme(pv[mid]) <= thresh)
      high = mid;
    else
      low = mid + 1;
  }
  pssm.cutoff = low;

  const size_t kept = (size_t)(pssm.top + 1 - pssm.cutoff);
  pssm.pval = xmalloc(kept * sizeof(double));
  pssm.log_pval = xmalloc(kept * sizeof(double));
  pssm.rank = xmalloc(kept * sizeof(uint32_t));
  uint32_t rank = 0;
  for (size_t i = kept; i-- > 0;) {
    pssm.pval[i] = round10_meme(pv[pssm.cutoff + (int)i]);
    pssm.log_pval[i] = log(pssm.pval[i]);
    if (i + 1 < kept && pssm.pval[i] != pssm.pval[i + 1])
      rank++;
    pssm.rank[i] = rank;
  }
  free(pv);

  /* table[block][4-mer]: that block's contribution to both strands. */
  pssm.table = xmalloc((size_t)pssm.blocks * 256 * sizeof(uint64_t));
  for (int block = 0; block < pssm.blocks; block++) {
    for (unsigned code = 0; code < 256; code++) {
      uint32_t forward = 0, reverse = 0;
      for (int j = 0; j < 4 && block * 4 + j < w; j++) {
        const int i = block * 4 + j;
        const unsigned base = (code >> (2 * j)) & 3;
        forward += (uint32_t)scores[i * 4 + (int)base];
        reverse += (uint32_t)scores[(w - 1 - i) * 4 + (int)(3 - base)];
      }
      pssm.table[block * 256 + (int)code] = (uint64_t)forward | ((uint64_t)reverse << 32);
    }
  }
  free(scores);
  return pssm;
}

void free_pssm(Pssm* pssm) {
  free(pssm->table);
  free(pssm->pval);
  free(pssm->log_pval);
  free(pssm->rank);
  memset(pssm, 0, sizeof(*pssm));
}
