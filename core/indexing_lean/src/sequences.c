/* FASTA promoters and their listed lengths, encoded once for every motif. */
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

#include "pmet.h"

typedef struct {
  const char* name;
  size_t value;
} Named;

static int compare_named(const void* lhs, const void* rhs) {
  return strcmp(((const Named*)lhs)->name, ((const Named*)rhs)->name);
}

static int compare_named_then_value(const void* lhs, const void* rhs) {
  const int by_name = compare_named(lhs, rhs);
  const size_t a = ((const Named*)lhs)->value, b = ((const Named*)rhs)->value;
  return by_name ? by_name : (a < b ? -1 : a > b);
}

/* Only the first record of a name counts, as in interval_lengths.py: a second
 * one would enter a motif's top-N twice. */
static void drop_repeated_names(SequenceSet* set) {
  Named* order = xmalloc(set->count * sizeof(Named));
  for (size_t i = 0; i < set->count; i++)
    order[i] = (Named){set->items[i].name, i};
  qsort(order, set->count, sizeof(Named), compare_named_then_value);
  bool* repeated = xcalloc(set->count, sizeof(bool));
  for (size_t i = 1; i < set->count; i++)
    repeated[order[i].value] = compare_named(&order[i - 1], &order[i]) == 0;
  free(order);
  size_t kept = 0;
  for (size_t i = 0; i < set->count; i++) {
    if (repeated[i])
      free(set->items[i].name);
    else
      set->items[kept++] = set->items[i];
  }
  free(repeated);
  if (kept < set->count)
    fprintf(stderr, "warning: %zu duplicate sequence record(s) ignored\n", set->count - kept);
  set->count = kept;
}

/* name -> listed length, sorted by name */
static Named* read_lengths(char* data, const char* path, size_t* count) {
  Named* items = NULL;
  size_t size = 0, capacity = 0;
  char* cursor = data;
  for (char* line; (line = next_line(&cursor));) {
    char* save = NULL;
    const char* name = strtok_r(line, " \t\r", &save);
    if (!name)
      continue;
    const char* value = strtok_r(NULL, " \t\r", &save);
    char* end = NULL;
    const long long length = value ? strtoll(value, &end, 10) : 0;
    if (!value || *end || length <= 0 || length > INT32_MAX)
      die("%s: bad promoter length for %s", path, name);
    if (size == capacity) {
      capacity = capacity ? capacity * 2 : 1024;
      items = xrealloc(items, capacity * sizeof(Named));
    }
    items[size++] = (Named){name, (size_t)length};
  }
  qsort(items, size, sizeof(Named), compare_named);
  for (size_t i = 1; i < size; i++)
    if (strcmp(items[i - 1].name, items[i].name) == 0)
      die("%s: duplicate promoter length entry: %s", path, items[i].name);
  *count = size;
  return items;
}

static uint8_t base_code(char c) {
  switch (c) {
  case 'A':
  case 'a':
    return 0;
  case 'C':
  case 'c':
    return 1;
  case 'G':
  case 'g':
    return 2;
  case 'T':
  case 't':
    return 3;
  default:
    return 4;
  }
}

typedef struct {
  SequenceSet set;
  size_t sequence_capacity, base_count, base_capacity, run_count, run_capacity;
} Builder;

/* Turn the plain codes of the last sequence into runs and packed 4-mers. */
static void finish_sequence(Builder* b) {
  if (b->set.count == 0)
    return;
  Sequence* s = &b->set.items[b->set.count - 1];
  s->length = b->base_count - s->offset;
  if (s->length > INT32_MAX)
    die("sequence %s is too long", s->name);
  uint8_t* codes = b->set.kmers + s->offset;
  s->first_run = b->run_count;
  for (size_t i = 0; i < s->length;) {
    if (codes[i] > 3) {
      i++;
      continue;
    }
    size_t end = i;
    while (end < s->length && codes[end] <= 3)
      end++;
    if (b->run_count == b->run_capacity) {
      b->run_capacity = b->run_capacity ? b->run_capacity * 2 : 4096;
      b->set.runs = xrealloc(b->set.runs, b->run_capacity * sizeof(Run));
    }
    b->set.runs[b->run_count++] = (Run){(uint32_t)i, (uint32_t)end};
    i = end;
  }
  s->run_count = b->run_count - s->first_run;
  /* In place, front to back: position i only reads positions >= i. */
  for (size_t i = 0; i < s->length; i++) {
    unsigned packed = 0;
    for (size_t j = 0; j < 4 && i + j < s->length; j++)
      packed |= (unsigned)(codes[i + j] & 3) << (2 * j);
    codes[i] = (uint8_t)packed;
  }
}

static void start_sequence(Builder* b, const char* header) {
  const char* name = header;
  while (*name && isspace((unsigned char)*name))
    name++;
  size_t length = 0;
  while (name[length] && !isspace((unsigned char)name[length]))
    length++;
  if (length == 0)
    die("FASTA record without a name");
  if (b->set.count == b->sequence_capacity) {
    b->sequence_capacity = b->sequence_capacity ? b->sequence_capacity * 2 : 1024;
    b->set.items = xrealloc(b->set.items, b->sequence_capacity * sizeof(Sequence));
  }
  Sequence* s = &b->set.items[b->set.count++];
  memset(s, 0, sizeof(*s));
  s->name = xstrndup(name, length);
  s->offset = b->base_count;
}

SequenceSet read_sequences(const char* fasta_path, const char* lengths_path) {
  size_t size = 0;
  char* fasta = read_file(fasta_path, &size);
  Builder b = {0};
  b.base_capacity = size + 1;
  b.set.kmers = xmalloc(b.base_capacity);

  char* cursor = fasta;
  for (char* line; (line = next_line(&cursor));) {
    if (*line == '>') {
      finish_sequence(&b);
      start_sequence(&b, line + 1);
      continue;
    }
    for (const char* p = line; *p; p++) {
      if (isspace((unsigned char)*p))
        continue;
      if (b.set.count == 0)
        die("%s: sequence data before the first '>' header", fasta_path);
      b.set.kmers[b.base_count++] = base_code(*p);
    }
  }
  finish_sequence(&b);
  free(fasta);
  if (b.set.count == 0)
    die("%s: no sequences", fasta_path);
  if (b.set.count > UINT32_MAX)
    die("%s: too many sequences", fasta_path);

  drop_repeated_names(&b.set);

  char* lengths_data = read_file(lengths_path, NULL);
  size_t listed_count = 0;
  Named* listed = read_lengths(lengths_data, lengths_path, &listed_count);

  Named* order = xmalloc(b.set.count * sizeof(Named));
  for (size_t i = 0; i < b.set.count; i++)
    order[i] = (Named){b.set.items[i].name, i};
  qsort(order, b.set.count, sizeof(Named), compare_named);

  size_t mismatches = 0;
  for (size_t i = 0; i < b.set.count; i++) {
    Sequence* s = &b.set.items[order[i].value];
    s->name_rank = (uint32_t)i;
    const Named key = {s->name, 0};
    const Named* found = bsearch(&key, listed, listed_count, sizeof(Named), compare_named);
    if (!found)
      die("sequence %s not found in %s", s->name, lengths_path);
    s->listed = found->value;
    /* Hits come from the whole sequence, so a shorter listed length would
     * undercount the possible locations and inflate significance. */
    if (s->listed < s->length)
      die("%s: sequence %s is %zu bp but listed as %zu", lengths_path, s->name, s->length, s->listed);
    mismatches += s->listed != s->length;
  }
  if (mismatches)
    fprintf(stderr, "warning: %zu sequence(s) differ in length from %s; the listed lengths are used\n", mismatches,
            lengths_path);
  free(order);
  free(listed);
  free(lengths_data);
  return b.set;
}

void free_sequences(SequenceSet* set) {
  for (size_t i = 0; i < set->count; i++)
    free(set->items[i].name);
  free(set->items);
  free(set->kmers);
  free(set->runs);
  memset(set, 0, sizeof(*set));
}
