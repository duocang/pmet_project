import type { AdminSettings } from '../types';
import { client, unwrap } from './client';

const task = (taskId: string) => ({ params: { path: { task_id: taskId } } });

export const adminApi = {
  login: (token: string) => unwrap(client.POST('/api/admin/login', { body: { token } })),
  logout: () => unwrap(client.POST('/api/admin/logout')),
  me: () => unwrap(client.GET('/api/admin/me')),

  getSettings: () => unwrap(client.GET('/api/admin/settings')),
  updateSettings: (settings: AdminSettings) =>
    unwrap(client.PUT('/api/admin/settings', { body: settings })),

  stats: (days: number) => unwrap(client.GET('/api/admin/stats', { params: { query: { days } } })),

  audit: (query?: { n?: number; category?: 'admin' | 'mail' }) =>
    unwrap(client.GET('/api/admin/audit', { params: { query } })),

  rotateToken: () => unwrap(client.POST('/api/admin/rotate-token')),
  cleanupPreview: () => unwrap(client.GET('/api/admin/cleanup/preview')),
  cleanupRun: () => unwrap(client.POST('/api/admin/cleanup/run')),
  health: () => unwrap(client.GET('/api/admin/health/check')),

  taskDebug: (taskId: string) =>
    unwrap(client.GET('/api/admin/task/{task_id}/debug', task(taskId))),
  taskSetNote: (taskId: string, note: string | null) =>
    unwrap(client.PUT('/api/admin/task/{task_id}/note', { ...task(taskId), body: { note } })),
  taskRerun: (taskId: string) =>
    unwrap(client.POST('/api/admin/task/{task_id}/rerun', task(taskId))),
};
