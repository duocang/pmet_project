import type { UploadResponse } from '../types';
import { API_URL, client, toApiError, unwrap } from './client';
import type { paths } from './schema';

const UPLOAD_PATH: keyof paths = '/api/files/upload';

function formData(fields: Record<string, string | Blob>): FormData {
  const data = new FormData();
  Object.entries(fields).forEach(([key, value]) => data.append(key, value));
  return data;
}

export const fileApi = {
  // Session id + token required by upload, use-example, delete and task
  // creation. Issued once when the submit page mounts.
  issueSession: () => unwrap(client.POST('/api/files/issue-session')),

  // The one call not made through `client`: fetch cannot report upload
  // progress, XMLHttpRequest can. Session headers let the server reject a
  // caller before it reads a large body.
  upload: (
    file: File,
    fileType: string,
    taskId: string,
    sessionToken: string,
    onProgress?: (pct: number) => void,
  ): Promise<UploadResponse> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_URL}${UPLOAD_PATH}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-PMET-Session-Id', taskId);
      xhr.setRequestHeader('X-PMET-Session-Token', sessionToken);
      xhr.responseType = 'json';
      if (onProgress) {
        xhr.upload.onprogress = (e) => onProgress(Math.round((e.loaded / (e.total || e.loaded || 1)) * 100));
      }
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.response as UploadResponse) : reject(toApiError(xhr.status, xhr.response)));
      xhr.onerror = () => reject(new Error(`Upload of ${file.name} failed: network error`));
      xhr.send(formData({ file, file_type: fileType }));
    }),

  // Points the task at a read-only demo file instead of re-uploading it.
  useExample: (taskId: string, mode: string, slot: string, sessionToken: string) => {
    const body = { task_id: taskId, mode, slot, session_token: sessionToken };
    return unwrap(client.POST('/api/files/use-example', { body, bodySerializer: () => formData(body) }));
  },

  deleteUpload: async (path: string, sessionToken?: string): Promise<void> => {
    // The token travels as a header so it stays out of URLs and logs.
    await unwrap(client.DELETE('/api/files/upload', {
      params: {
        query: { path },
        header: sessionToken ? { 'X-PMET-Session-Token': sessionToken } : undefined,
      },
    }));
  },

  previewUpload: (taskId: string, slot: 'genes' | 'fasta' | 'gff3' | 'meme') =>
    unwrap(client.GET('/api/files/preview/{task_id}/{slot}', {
      params: { path: { task_id: taskId, slot } },
    })),
};
