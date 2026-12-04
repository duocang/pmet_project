import axios from 'axios';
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
  // progress. Session headers let the server reject a caller before it
  // reads a large body.
  upload: async (
    file: File,
    fileType: string,
    taskId: string,
    sessionToken: string,
    onProgress?: (pct: number) => void,
  ): Promise<UploadResponse> => {
    try {
      const response = await axios.post<UploadResponse>(
        `${API_URL}${UPLOAD_PATH}`,
        formData({ file, file_type: fileType }),
        {
          withCredentials: true,
          headers: { 'X-PMET-Session-Id': taskId, 'X-PMET-Session-Token': sessionToken },
          onUploadProgress: onProgress
            ? (e) => onProgress(Math.round((e.loaded / (e.total || e.loaded || 1)) * 100))
            : undefined,
        },
      );
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response) {
        throw toApiError(error.response.status, error.response.data);
      }
      throw error;
    }
  },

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
