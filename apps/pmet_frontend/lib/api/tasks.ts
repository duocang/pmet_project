import type { EstimatePayload, TaskCreate } from '../types';
import { client, unwrap } from './client';
import { apiUrl } from './urls';

export const taskApi = {
  create: (task: TaskCreate) => unwrap(client.POST('/api/tasks', { body: task })),

  get: (taskId: string) =>
    unwrap(client.GET('/api/tasks/{task_id}', { params: { path: { task_id: taskId } } })),

  list: (filter: { email?: string; task_id?: string } = {}, limit = 50, offset = 0) =>
    unwrap(client.GET('/api/tasks', { params: { query: { ...filter, limit, offset } } })),

  downloadResult: apiUrl.taskResult,

  cancel: (taskId: string, reason?: string) =>
    unwrap(client.POST('/api/tasks/{task_id}/cancel', {
      params: { path: { task_id: taskId } },
      body: { reason },
    })),

  estimate: (payload: EstimatePayload, signal?: AbortSignal) =>
    unwrap(client.POST('/api/tasks/estimate', { body: payload, signal })),

  progress: (taskId: string) =>
    unwrap(client.GET('/api/tasks/{task_id}/progress', { params: { path: { task_id: taskId } } })),
};
