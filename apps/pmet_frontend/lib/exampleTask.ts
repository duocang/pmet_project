import { apiUrl } from './api';
import type { TaskResponse } from './types';

/** /tasks/example: a finished task to look at before submitting one. */
export const EXAMPLE_TASK_ID = 'example';

/**
 * The significant rows (Bonferroni p.adj ≤ 0.05) of a real run: the built-in Arabidopsis
 * Franco-Zorrilla index and the default gene list, data/genes/immune_response.txt.
 * Made with:
 *   ./pmet pair -d data/precomputed_indexes/Arabidopsis_thaliana/Franco-Zorrilla_et_al_2014 \
 *     -g data/genes/immune_response.txt -o <dir>
 * and kept to the rows whose column 9 is ≤ 0.05. Run it again when that gene list changes.
 */
export const EXAMPLE_RESULT_URL = apiUrl.exampleTask(); // data/examples/example_task/motif_output.txt

export const EXAMPLE_TASK: TaskResponse = {
  task_id: EXAMPLE_TASK_ID,
  status: 'completed',
  effective_status: null,
  mode: 'promoters_pre',
  email: '—',
  result_link: null,
  result_size_bytes: null,
  partial_result_link: null,
  partial_result_size_bytes: null,
  created_at: '2026-12-05T00:00:00Z',
  started_at: null,
  completed_at: null,
  error_message: null,
  ic_threshold: 4,
  max_match: 5,
  promoter_num: 5000,
  fimo_threshold: 0.05,
  promoter_length: 1000,
  utr5: 'Yes',
  promoters_overlap: 'NoOverlap',
  genes_file: 'data/genes/immune_response.txt',
  fasta_file: null,
  gff3_file: null,
  meme_file: null,
  premade_index: 'data/precomputed_indexes/Arabidopsis_thaliana/Franco-Zorrilla_et_al_2014',
  indexing_species: 'Arabidopsis_thaliana',
  indexing_motif_db: 'Franco-Zorrilla_et_al_2014',
  runtime_estimate: null,
  ncpu: null,
  stages: null,
  warnings: null,
  admin_note: null,
};
