import { client, unwrap } from './client';

export const resultsApi = {
  get: (taskId: string, query?: {
    cluster?: string;
    p_adj_max?: number;
    limit?: number;
    offset?: number;
  }) => unwrap(client.GET('/api/results/{task_id}', { params: { path: { task_id: taskId }, query } })),

  summary: (taskId: string) =>
    unwrap(client.GET('/api/results/{task_id}/summary', { params: { path: { task_id: taskId } } })),

  genesUsed: (taskId: string) =>
    unwrap(client.GET('/api/results/{task_id}/genes-used', { params: { path: { task_id: taskId } } })),

  // The whole motif_output.txt, unfiltered, so /visualize?task=<id> parses
  // the same bytes as an uploaded file.
  raw: async (taskId: string): Promise<string> =>
    (await unwrap(client.GET('/api/results/{task_id}/raw', {
      params: { path: { task_id: taskId } },
      parseAs: 'text',
    }))) as string,
};
