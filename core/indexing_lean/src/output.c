/* fimohits (text or PMETBN01 binary) and binomial_thresholds.txt. Spec 6. */
#include <errno.h>
#include <stdlib.h>
#include <string.h>

#include "pmet.h"

static char* join_path(const char* dir, const char* name, const char* extension) {
  const size_t size = strlen(dir) + strlen(name) + strlen(extension) + 2;
  char* path = xmalloc(size);
  snprintf(path, size, "%s/%s%s", dir, name, extension);
  return path;
}

static FILE* open_output(const char* path) {
  FILE* file = fopen(path, "wb");
  if (!file)
    die("cannot write %s: %s", path, strerror(errno));
  return file;
}

static void close_output(FILE* file, const char* path) {
  const int failed = ferror(file);
  if (fclose(file) != 0 || failed)
    die("error writing %s", path);
}

static double hit_score(const Pssm* pssm, int32_t scaled) {
  return round10_meme(scaled / pssm->scale + pssm->width * pssm->offset);
}

static void write_text(FILE* file, const Motif* motif, const Pssm* pssm, const SequenceSet* sequences,
                       const Promoter* promoters, size_t count, const KeptHit* hits) {
  for (size_t i = 0; i < count; i++) {
    const char* name = sequences->items[promoters[i].sequence].name;
    for (uint32_t j = 0; j < promoters[i].count; j++) {
      const KeptHit* h = &hits[promoters[i].first + j];
      fprintf(file, "%s\t%s\t%u\t%u\t%c\t%.10e\t%.10e\n", motif->id, name, h->start + 1,
              h->start + (uint32_t)pssm->width, h->strand, hit_score(pssm, h->score),
              pssm->pval[h->score - pssm->cutoff]);
    }
  }
}

static void put_u32(unsigned char* at, uint32_t value) {
  for (int i = 0; i < 4; i++)
    at[i] = (unsigned char)(value >> (8 * i));
}

static void put_f64(unsigned char* at, double value) {
  uint64_t bits;
  memcpy(&bits, &value, sizeof(bits));
  put_u32(at, (uint32_t)bits);
  put_u32(at + 4, (uint32_t)(bits >> 32));
}

static void write_binary(FILE* file, const Motif* motif, const Pssm* pssm, const SequenceSet* sequences,
                         const Promoter* promoters, size_t count, const KeptHit* hits) {
  size_t pool = 0, total = 0;
  for (size_t i = 0; i < count; i++) {
    pool += strlen(sequences->items[promoters[i].sequence].name) + 1;
    total += promoters[i].count;
  }
  const size_t name_length = strlen(motif->id);
  if (pool > UINT32_MAX || total > UINT32_MAX || name_length > UINT32_MAX)
    die("motif %s: too large for the binary format", motif->id);

  unsigned char header[24] = "PMETBN01";
  put_u32(header + 8, (uint32_t)total);
  put_u32(header + 12, (uint32_t)pool);
  put_u32(header + 16, (uint32_t)name_length);
  put_u32(header + 20, 0);
  fwrite(header, 1, sizeof(header), file);
  fwrite(motif->id, 1, name_length, file);
  for (size_t i = 0; i < count; i++) {
    const char* name = sequences->items[promoters[i].sequence].name;
    fwrite(name, 1, strlen(name) + 1, file);
  }
  uint32_t offset = 0;
  for (size_t i = 0; i < count; i++) {
    for (uint32_t j = 0; j < promoters[i].count; j++) {
      const KeptHit* h = &hits[promoters[i].first + j];
      unsigned char record[32] = {0};
      put_u32(record, offset);
      put_u32(record + 4, h->start + 1);
      put_u32(record + 8, h->start + (uint32_t)pssm->width);
      record[12] = (unsigned char)h->strand;
      put_f64(record + 16, hit_score(pssm, h->score));
      put_f64(record + 24, pssm->pval[h->score - pssm->cutoff]);
      fwrite(record, 1, sizeof(record), file);
    }
    offset += (uint32_t)strlen(sequences->items[promoters[i].sequence].name) + 1;
  }
}

void write_motif_hits(const char* outdir, bool text, const Motif* motif, const Pssm* pssm,
                      const SequenceSet* sequences, const Promoter* promoters, size_t count, const KeptHit* hits) {
  char* dir = join_path(outdir, "fimohits", "");
  char* path = join_path(dir, motif->stem, text ? ".txt" : ".bin");
  FILE* file = open_output(path);
  if (text)
    write_text(file, motif, pssm, sequences, promoters, count, hits);
  else
    write_binary(file, motif, pssm, sequences, promoters, count, hits);
  close_output(file, path);
  free(path);
  free(dir);
}

void remove_thresholds(const char* outdir) {
  char* path = join_path(outdir, "binomial_thresholds", ".txt");
  if (remove(path) != 0 && errno != ENOENT)
    die("cannot remove the previous %s: %s", path, strerror(errno));
  free(path);
}

/* Written last and renamed into place: an index with thresholds is complete. */
void write_thresholds(const char* outdir, const MotifSet* motifs, const double* thresholds, const bool* present) {
  char* path = join_path(outdir, "binomial_thresholds", ".txt");
  char* partial = join_path(outdir, "binomial_thresholds", ".txt.partial");
  FILE* file = open_output(partial);
  for (size_t i = 0; i < motifs->count; i++)
    if (present[i])
      fprintf(file, "%s\t%.15e\n", motifs->items[i].id, thresholds[i]);
  close_output(file, partial);
  if (rename(partial, path) != 0)
    die("cannot write %s: %s", path, strerror(errno));
  free(partial);
  free(path);
}
