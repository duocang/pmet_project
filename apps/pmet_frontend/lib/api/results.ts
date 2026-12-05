import { API_URL, client, toApiError, unwrap } from './client';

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
  /** Where two motifs sit in the promoters of a cluster's genes. The example task has its own route. */
  sites: (taskId: string, query: { cluster: string; a: string; b: string }) =>
    taskId === 'example'
      ? unwrap(client.GET('/api/demo/example-task/sites', { params: { query } }))
      : unwrap(client.GET('/api/results/{task_id}/sites', { params: { path: { task_id: taskId }, query } })),

  /**
   * The whole motif_output.txt. It can be several MB on a slow link, so the
   * bytes are counted as they come (`onProgress(received, total)`, total 0
   * when unknown) and a stalled download is given up after `stall` ms.
   */
  raw: async (taskId: string, onProgress?: (received: number, total: number) => void, stall = 30000): Promise<string> => {
    const abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), stall);
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), stall);
    };
    try {
      const res = await fetch(`${API_URL}/api/results/${encodeURIComponent(taskId)}/raw`, { credentials: 'include', signal: abort.signal });
      if (!res.ok) throw toApiError(res.status, await res.json().catch(() => null));
      const total = Number(res.headers.get('x-content-size')) || 0;
      if (!res.body) return await res.text();
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        parts.push(value);
        received += value.length;
        onProgress?.(received, total);
      }
      const all = new Uint8Array(received);
      let at = 0;
      for (const part of parts) {
        all.set(part, at);
        at += part.length;
      }
      return new TextDecoder().decode(all);
    } finally {
      clearTimeout(timer);
    }
  },
};
