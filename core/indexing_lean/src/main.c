/* Command line and the motif-level thread pool. Spec section 1. */
#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "pmet.h"

#define PMET_VERSION "pmet-index 1.0"

static const char* const usage =
    "usage: pmet_index [options] <motif.meme> <sequences.fa> <promoter_lengths.txt>\n"
    "  --bgfile F | --bfile F   0-order background (required)\n"
    "  --thresh F               per-site p-value threshold (1e-4)\n"
    "  --topk K                 non-overlapping hits kept per sequence (5)\n"
    "  --topn N                 sequences kept per motif (5000)\n"
    "  --motif-pseudo F         pseudocount (0.1)\n"
    "  --oc DIR | --o DIR       output directory (fimo_out)\n"
    "  --text-output            fimohits/*.txt instead of fimohits/*.bin\n"
    "  --poisson                Poisson tail instead of binomial\n"
    "  --norc                   forward strand only\n"
    "  --motif ID               only this motif (repeatable)\n"
    "  --threads T              threads (OMP_NUM_THREADS, else all cores)\n"
    "  --verbosity N            1 prints warnings and errors only\n"
    "  --no-qvalue --text --skip-matched-sequence   accepted, ignored\n";

typedef struct {
  const MotifSet* motifs;
  const SequenceSet* sequences;
  const double* bg;
  const Options* options;
  const bool* wanted;
  double* thresholds;
  bool* present;
  atomic_size_t next;
} Job;

static void* worker(void* argument) {
  Job* job = argument;
  Workspace* ws = new_workspace(job->sequences);
  for (;;) {
    const size_t i = atomic_fetch_add(&job->next, 1);
    if (i >= job->motifs->count)
      break;
    if (!job->wanted[i])
      continue;
    const Motif* motif = &job->motifs->items[i];
    job->present[i] =
        index_motif(motif, job->sequences, job->bg, job->options, ws, &job->thresholds[i]);
    if (!job->present[i])
      fprintf(stderr, "warning: motif %s has no hits; no fimohits file or threshold is written\n", motif->id);
  }
  free_workspace(ws);
  return NULL;
}

static double parse_double(const char* flag, const char* text) {
  char* end = NULL;
  errno = 0;
  const double value = strtod(text, &end);
  if (end == text || *end || !isfinite(value))
    die("option %s expects a number, got '%s'", flag, text);
  return value;
}

static size_t parse_count(const char* flag, const char* text) {
  char* end = NULL;
  errno = 0;
  const long long value = strtoll(text, &end, 10);
  if (end == text || *end || errno || value < 1 || value > INT32_MAX)
    die("option %s expects a positive integer, got '%s'", flag, text);
  return (size_t)value;
}

static size_t default_threads(void) {
  const char* env = getenv("OMP_NUM_THREADS");
  if (env && *env) {
    char* end = NULL;
    const long value = strtol(env, &end, 10);
    if (end != env && value > 0)
      return (size_t)value;
  }
  const long cores = sysconf(_SC_NPROCESSORS_ONLN);
  return cores > 0 ? (size_t)cores : 1;
}

int main(int argc, char** argv) {
  Options options = {.thresh = 1e-4,
                     .pseudocount = 0.1,
                     .topk = 5,
                     .topn = 5000,
                     .both_strands = true,
                     .outdir = "fimo_out"};
  const char* background = NULL;
  const char* positional[3];
  int positionals = 0;
  const char** selected = xmalloc((size_t)argc * sizeof(char*));
  size_t selected_count = 0, threads = 0;
  long verbosity = 2;

  for (int i = 1; i < argc; i++) {
    const char* a = argv[i];
    if (strncmp(a, "--", 2) != 0) {
      if (positionals == 3)
        die("unexpected argument '%s'\n%s", a, usage);
      positional[positionals++] = a;
      continue;
    }
    if (!strcmp(a, "--text-output")) {
      options.text_output = true;
    } else if (!strcmp(a, "--poisson")) {
      options.poisson = true;
    } else if (!strcmp(a, "--norc")) {
      options.both_strands = false;
    } else if (!strcmp(a, "--no-qvalue") || !strcmp(a, "--text") || !strcmp(a, "--skip-matched-sequence")) {
      /* accepted for compatibility with the fimo-based command line */
    } else if (!strcmp(a, "--version")) {
      puts(PMET_VERSION);
      return 0;
    } else if (!strcmp(a, "--help")) {
      fputs(usage, stdout);
      return 0;
    } else {
      if (i + 1 >= argc)
        die("unknown option or missing value: %s", a);
      const char* value = argv[++i];
      if (!strcmp(a, "--bgfile") || !strcmp(a, "--bfile"))
        background = value;
      else if (!strcmp(a, "--thresh"))
        options.thresh = parse_double(a, value);
      else if (!strcmp(a, "--motif-pseudo"))
        options.pseudocount = parse_double(a, value);
      else if (!strcmp(a, "--topk"))
        options.topk = parse_count(a, value);
      else if (!strcmp(a, "--topn"))
        options.topn = parse_count(a, value);
      else if (!strcmp(a, "--threads"))
        threads = parse_count(a, value);
      else if (!strcmp(a, "--oc") || !strcmp(a, "--o"))
        options.outdir = value;
      else if (!strcmp(a, "--motif"))
        selected[selected_count++] = value;
      else if (!strcmp(a, "--verbosity"))
        verbosity = strcmp(value, "0") ? (long)parse_count(a, value) : 0;
      else
        die("unknown option: %s\n%s", a, usage);
    }
  }
  if (positionals != 3)
    die("expected three input files\n%s", usage);
  if (!background)
    die("--bgfile is required");
  if (options.thresh < 0 || options.pseudocount < 0)
    die("--thresh and --motif-pseudo may not be negative");

  MotifSet motifs = read_meme(positional[0]);
  double bg[4];
  read_background(background, options.both_strands, bg);
  SequenceSet sequences = read_sequences(positional[1], positional[2]);

  bool* wanted = xcalloc(motifs.count, sizeof(bool));
  size_t wanted_count = 0;
  for (size_t i = 0; i < motifs.count; i++) {
    wanted[i] = selected_count == 0;
    for (size_t j = 0; j < selected_count; j++)
      wanted[i] = wanted[i] || strcmp(selected[j], motifs.items[i].id) == 0;
    wanted_count += wanted[i];
  }
  if (!wanted_count)
    die("no motif matches --motif");

  char* hits_dir = xmalloc(strlen(options.outdir) + sizeof("/fimohits"));
  sprintf(hits_dir, "%s/fimohits", options.outdir);
  make_directories(hits_dir);
  remove_thresholds(options.outdir); /* a failed run must not look complete */

  if (!threads)
    threads = default_threads();
  if (threads > wanted_count)
    threads = wanted_count;
  if (verbosity >= 2)
    fprintf(stderr, "%s: %zu motif(s), %zu sequence(s), %zu thread(s)\n", PMET_VERSION, wanted_count,
            sequences.count, threads);

  Job job = {.motifs = &motifs,
             .sequences = &sequences,
             .bg = bg,
             .options = &options,
             .wanted = wanted,
             .thresholds = xcalloc(motifs.count, sizeof(double)),
             .present = xcalloc(motifs.count, sizeof(bool))};
  atomic_init(&job.next, 0);
  pthread_t* pool = xmalloc(threads * sizeof(pthread_t));
  size_t started = 0;
  while (started + 1 < threads && pthread_create(&pool[started], NULL, worker, &job) == 0)
    started++;
  worker(&job); /* this thread works too, and covers any failed creation */
  for (size_t i = 0; i < started; i++)
    pthread_join(pool[i], NULL);

  write_thresholds(options.outdir, &motifs, job.thresholds, job.present);

  free(pool);
  free(job.thresholds);
  free(job.present);
  free(wanted);
  free(selected);
  free(hits_dir);
  free_sequences(&sequences);
  free_motifs(&motifs);
  return 0;
}
