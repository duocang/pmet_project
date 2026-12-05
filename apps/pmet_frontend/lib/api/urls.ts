// Links the browser follows or fetches as plain files. Paths are checked
// against the generated schema, so a renamed route fails the type check.
import { API_URL } from './client';
import type { paths } from './schema';

function url(path: keyof paths, params: Record<string, string> = {}, query = ''): string {
  const filled = path.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(params[key]));
  return `${API_URL}${filled}${query}`;
}

export const apiUrl = {
  taskResult: (taskId: string) => url('/api/tasks/{task_id}/result', { task_id: taskId }),
  demoFile: (mode: string, kind: string) => url('/api/demo/{mode}/{kind}', { mode, kind }),
  demoPreview: (mode: string, kind: string, lines = 80) =>
    url('/api/demo/{mode}/{kind}/preview', { mode, kind }, `?lines=${lines}`),
  exampleResult: () => url('/api/demo/example-result'),
  exampleTask: () => url('/api/demo/example-task'),
  motifDatabaseFile: (name: string) => url('/api/indexing/motif-databases/{name}/file', { name }),
};
