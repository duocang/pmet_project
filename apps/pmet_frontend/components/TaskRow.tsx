'use client';

import Link from 'next/link';
import { taskApi } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { formatBytes, parseTime, summarizeError } from '@/lib/runtime';
import type { TaskResponse } from '@/lib/types';
import TaskStatusBadge from './TaskStatusBadge';

const fileName = (path: string | null) => path?.split('/').pop() ?? '';
const size = (bytes: number | null) => (bytes == null ? '' : ` (${formatBytes(bytes)})`);
const ACTION = 'whitespace-nowrap font-medium text-primary-700 hover:underline';

/** One row of the task table. `onCancel` is only given to admins. */
export default function TaskRow({ task, showEmail, onCancel }: { task: TaskResponse; showEmail: boolean; onCancel?: () => void }) {
  const { t } = useTranslation();
  const active = task.status === 'pending' || task.status === 'running';
  const motifs = task.indexing_motif_db?.replace(/_/g, ' ') ?? fileName(task.meme_file);
  return (
    <tr>
      <td>
        <Link href={`/tasks/${task.task_id}`} className="mono text-xs font-medium text-primary-700 hover:underline">{task.task_id}</Link>
        {showEmail && <p className="mt-1 text-xs text-slate-600">{task.email}</p>}
      </td>
      <td className="max-w-xs">
        <p className="break-all font-medium text-slate-900">{fileName(task.genes_file) || '—'}</p>
        {task.error_message && <p className="mt-1 text-xs text-red-700">{summarizeError(task.error_message)}</p>}
      </td>
      <td className="whitespace-nowrap">{t(`mode.${task.mode}`)}</td>
      <td>
        <p className="italic">{task.indexing_species?.replace(/_/g, ' ') ?? (fileName(task.fasta_file) || '—')}</p>
        <p className="mono mt-1 text-xs text-slate-600">{motifs}</p>
      </td>
      <td className="mono whitespace-nowrap text-xs">{parseTime(task.created_at).toLocaleString()}</td>
      <td><TaskStatusBadge status={task.effective_status ?? task.status} /></td>
      <td>
        <div className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-xs">
          {(task.status === 'completed' || task.partial_result_link) && (
            <Link href={`/tasks/${task.task_id}?view=heatmap`} className={ACTION}>{t('tasks.view')}</Link>
          )}
          {task.status === 'completed' && task.result_link && (
            <a href={taskApi.downloadResult(task.task_id)} className={ACTION}>{t('taskcard.download')}{size(task.result_size_bytes)}</a>
          )}
          {task.partial_result_link && (
            <a href={task.partial_result_link} download={`${task.task_id}_motif_output.txt`} className={ACTION}>
              {t('task.download_partial')}{size(task.partial_result_size_bytes)}
            </a>
          )}
          {active && onCancel && (
            <button type="button" onClick={onCancel} className="whitespace-nowrap font-medium text-red-700 hover:underline">
              {t('admin.cancel.button')}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
