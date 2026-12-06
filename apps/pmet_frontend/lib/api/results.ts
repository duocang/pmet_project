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

  /** Where two motifs sit in the promoters of a cluster's genes. The example task has its own route. */
  sites: (taskId: string, query: { cluster: string; a: string; b: string }) =>
    taskId === 'example'
      ? unwrap(client.GET('/api/demo/example-task/sites', { params: { query } }))
      : unwrap(client.GET('/api/results/{task_id}/sites', { params: { path: { task_id: taskId }, query } })),

  /**
   * The rows of motif_output.txt that can pass the page's filters (Bonferroni p.adj below 1),
   * and each cluster's number of genes over all its rows. A large result is mostly rows at 1.
   * It can still be MB on a slow link, so the bytes are counted as they come
   * (`onProgress(received, total)`, total 0 when unknown) and a stalled download is given up after `stall` ms.
   */
  significant: async (
    taskId: string,
    onProgress?: (received: number, total: number) => void,
    stall = 30000,
  ): Promise<{ text: string; clusterGenes: Record<string, number> | null }> => {
    const abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), stall);
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), stall);
    };
    try {
      const res = await fetch(`${API_URL}/api/results/${encodeURIComponent(taskId)}/raw?significant=true`, { credentials: 'include', signal: abort.signal });
      if (!res.ok) throw toApiError(res.status, await res.json().catch(() => null));
      const total = Number(res.headers.get('x-content-size')) || 0;
      let clusterGenes: Record<string, number> | null = null;
      try {
        clusterGenes = JSON.parse(res.headers.get('x-cluster-genes') ?? 'null');
      } catch {
        // Counted from the rows instead.
      }
      if (!res.body) return { text: await res.text(), clusterGenes };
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
      return { text: new TextDecoder().decode(all), clusterGenes };
    } finally {
      clearTimeout(timer);
    }
  },
};
