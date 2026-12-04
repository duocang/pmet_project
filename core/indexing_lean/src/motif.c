/* MEME text motifs and 0-order background files. */
#include <ctype.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "pmet.h"

static bool starts_with(const char* line, const char* prefix) {
  return strncmp(line, prefix, strlen(prefix)) == 0;
}

static const char* skip_space(const char* p) {
  while (*p && isspace((unsigned char)*p))
    p++;
  return p;
}

/* "key= value" or "key=value" inside a matrix header line. */
static bool header_value(const char* line, const char* key, double* out) {
  const char* at = strstr(line, key);
  if (!at)
    return false;
  at += strlen(key);
  char* end = NULL;
  const double value = strtod(at, &end);
  if (end == at)
    die("bad value for '%s' in: %s", key, line);
  *out = value;
  return true;
}

/* Exactly four numbers on the line. */
static bool parse_row(const char* line, double row[4]) {
  const char* p = line;
  for (int i = 0; i < 4; i++) {
    char* end = NULL;
    row[i] = strtod(p, &end);
    if (end == p)
      return false;
    p = end;
  }
  return *skip_space(p) == '\0';
}

static void check_row(const double row[4], const char* id) {
  double total = 0;
  for (int i = 0; i < 4; i++) {
    if (!isfinite(row[i]) || row[i] < 0)
      die("motif %s: probabilities must be finite and non-negative", id);
    total += row[i];
  }
  if (total <= 0)
    die("motif %s: a matrix row sums to zero", id);
}

typedef struct {
  char** items;
  size_t count, next;
} Lines;

static Lines split_lines(char* data) {
  Lines lines = {NULL, 0, 0};
  size_t capacity = 0;
  char* cursor = data;
  for (char* line; (line = next_line(&cursor));) {
    if (lines.count == capacity) {
      capacity = capacity ? capacity * 2 : 1024;
      lines.items = xrealloc(lines.items, capacity * sizeof(char*));
    }
    lines.items[lines.count++] = line;
  }
  return lines;
}

static void read_matrix(Motif* motif, const char* header, Lines* lines) {
  if (motif->prob)
    die("motif %s has two letter-probability matrices", motif->id);
  double value = 0;
  if (header_value(header, "alength=", &value) && value != 4)
    die("motif %s: only DNA motifs (alength= 4) are supported", motif->id);
  long expected = 0;
  if (header_value(header, "w=", &value)) {
    if (value < 1 || value > PMET_MAX_WIDTH || value != floor(value))
      die("motif %s: unsupported width", motif->id);
    expected = (long)value;
  }
  motif->nsites = 20;
  if (header_value(header, "nsites=", &value)) {
    if (!isfinite(value))
      die("motif %s: nsites is not a finite number", motif->id);
    if (value >= 1)
      motif->nsites = floor(value); /* as MEME reads it */
  }

  size_t capacity = 0;
  long width = 0;
  for (; lines->next < lines->count && (expected == 0 || width < expected); lines->next++) {
    const char* line = lines->items[lines->next];
    if (width == 0 && *skip_space(line) == '\0')
      continue;
    double row[4];
    if (!parse_row(line, row))
      break; /* left for the caller to read */
    check_row(row, motif->id);
    if (width >= PMET_MAX_WIDTH)
      die("motif %s: wider than %d", motif->id, PMET_MAX_WIDTH);
    if ((size_t)(width + 1) * 4 > capacity) {
      capacity = capacity ? capacity * 2 : 64;
      motif->prob = xrealloc(motif->prob, capacity * sizeof(double));
    }
    memcpy(motif->prob + width * 4, row, sizeof(row));
    width++;
  }
  double extra[4];
  if (expected && width == expected && lines->next < lines->count && parse_row(lines->items[lines->next], extra))
    die("motif %s: more matrix rows than w= %ld", motif->id, expected);
  if (width == 0 || (expected && width != expected))
    die("motif %s: expected %ld matrix rows, found %ld", motif->id, expected, width);
  motif->width = (int)width;
}

static char* output_stem(const char* id) {
  if (*id == '+')
    id++;
  char* stem = xstrndup(id, strlen(id));
  for (char* p = stem; *p; p++)
    if (*p >= 'a' && *p <= 'z')
      *p = (char)(*p - 'a' + 'A');
  return stem;
}

static int compare_strings(const void* lhs, const void* rhs) {
  return strcmp(*(const char* const*)lhs, *(const char* const*)rhs);
}

MotifSet read_meme(const char* path) {
  char* data = read_file(path, NULL);
  Lines lines = split_lines(data);
  MotifSet set = {NULL, 0};
  size_t capacity = 0;
  Motif* current = NULL;

  while (lines.next < lines.count) {
    const char* line = lines.items[lines.next++];
    if (starts_with(line, "ALPHABET")) {
      const char* p = skip_space(line + strlen("ALPHABET"));
      if (*p == '=')
        p = skip_space(p + 1);
      if (strncmp(p, "ACGT", 4) != 0 || *skip_space(p + 4) != '\0')
        die("%s: only 'ALPHABET= ACGT' is supported", path);
    } else if (starts_with(line, "MOTIF") && isspace((unsigned char)line[5])) {
      const char* id = skip_space(line + 5);
      size_t length = 0;
      while (id[length] && !isspace((unsigned char)id[length]))
        length++;
      if (length == 0)
        die("%s: MOTIF line without an id", path);
      if (set.count == capacity) {
        capacity = capacity ? capacity * 2 : 128;
        set.items = xrealloc(set.items, capacity * sizeof(Motif));
      }
      current = &set.items[set.count++];
      memset(current, 0, sizeof(*current));
      current->id = xstrndup(id, length);
      if (strchr(current->id, '/'))
        die("motif id may not contain '/': %s", current->id);
      current->stem = output_stem(current->id);
      if (!*current->stem)
        die("%s: empty motif id", path);
      if (*current->stem == '.')
        die("motif id may not start with '.' (pairing skips hidden files): %s", current->id);
    } else if (starts_with(line, "letter-probability matrix")) {
      if (!current)
        die("%s: matrix before the first MOTIF line", path);
      read_matrix(current, line, &lines);
    }
  }
  free(lines.items);
  free(data);

  if (set.count == 0)
    die("%s: no motifs found", path);
  const char** stems = xmalloc(set.count * sizeof(char*));
  for (size_t i = 0; i < set.count; i++) {
    if (!set.items[i].prob)
      die("motif %s has no letter-probability matrix", set.items[i].id);
    stems[i] = set.items[i].stem;
  }
  qsort(stems, set.count, sizeof(char*), compare_strings);
  for (size_t i = 1; i < set.count; i++)
    if (strcmp(stems[i - 1], stems[i]) == 0)
      die("duplicate motif id (ignoring case): %s", stems[i]);
  free(stems);
  return set;
}

void read_background(const char* path, bool both_strands, double bg[4]) {
  char* data = read_file(path, NULL);
  char* cursor = data;
  bool seen[4] = {false, false, false, false};
  for (char* line; (line = next_line(&cursor));) {
    const char* p = skip_space(line);
    if (*p == '\0' || *p == '#' || (p[1] && !isspace((unsigned char)p[1])))
      continue; /* comments and higher-order entries */
    const char* at = strchr("ACGT", toupper((unsigned char)*p));
    if (!at)
      die("%s: unknown letter in background: %s", path, line);
    const int base = (int)(at - "ACGT");
    char* end = NULL;
    const double value = strtod(p + 1, &end);
    if (end == p + 1 || *skip_space(end) || !isfinite(value) || value < 0)
      die("%s: bad background line: %s", path, line);
    if (seen[base])
      die("%s: letter listed twice: %s", path, line);
    seen[base] = true;
    bg[base] = value;
  }
  free(data);
  if (!seen[0] || !seen[1] || !seen[2] || !seen[3])
    die("%s: background needs A, C, G and T", path);

  if (both_strands) {
    const double at = (bg[0] + bg[3]) / 2.0, cg = (bg[1] + bg[2]) / 2.0;
    bg[0] = bg[3] = at;
    bg[1] = bg[2] = cg;
  }
  const double pseudo = 5e-7;
  double total = bg[0] + bg[1] + bg[2] + bg[3] + 4 * pseudo;
  for (int i = 0; i < 4; i++)
    bg[i] = (bg[i] + pseudo) / total;
  total = bg[0] + bg[1] + bg[2] + bg[3];
  if (total != 1.0)
    for (int i = 0; i < 4; i++)
      bg[i] /= total;
}

void free_motifs(MotifSet* motifs) {
  for (size_t i = 0; i < motifs->count; i++) {
    free(motifs->items[i].id);
    free(motifs->items[i].stem);
    free(motifs->items[i].prob);
  }
  free(motifs->items);
  motifs->items = NULL;
  motifs->count = 0;
}
