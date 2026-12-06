'use client';

import { useState, useEffect, Fragment, Suspense } from 'react';
import { resultsApi, taskApi } from '@/lib/api';
import { TaskResponse, TaskProgress } from '@/lib/types';
import TaskStatusBadge from '@/components/TaskStatusBadge';
import Link from 'next/link';
import { useTranslation } from '@/lib/i18n';
import { TranslationKey } from '@/lib/translations';
import { formatBytes, formatRuntimeRange, humanizeIdentifier, parseTime, summarizeError } from '@/lib/runtime';
import StageBadge from '@/components/StageBadge';
import ResultWorkspace from '@/components/ResultWorkspace';
import { MotifResult, parsePmetFile } from '@/lib/pmetFile';
import FileDrawer from '@/components/FileDrawer';
import { AdminTaskPanel } from '@/components/admin/AdminTaskPanel';
import { EXAMPLE_RESULT_URL, EXAMPLE_TASK, EXAMPLE_TASK_ID } from '@/lib/exampleTask';
import LocalResultPage from '@/components/LocalResultPage';

type PreviewSlot = 'genes' | 'fasta' | 'gff3' | 'meme';

// A path counts as user-uploaded when it lives in any task's `upload/`
// subdir under `results/`. Be tolerant of both layouts the backend
// writes — host-CLI default is `results/app/<id>/upload/...` and the
// docker container (PMET_RESULT_DIR_REL=results, see
// deploy/compose.yml) drops the `app/` segment to
// `results/<id>/upload/...`. The `/upload/` segment is the unique
// discriminator either way; server-side reference data
// (data/reference/, data/precomputed_indexes/) doesn't go near it.
function isUserUpload(path: string | null | undefined): boolean {
  if (!path) return false;
  return /(?:^|\/)results\/.+\/upload\//.test(path);
}

interface PageProps {
  params: { id: string };
}

const MODE_KEYS: Record<string, TranslationKey> = {
  promoters_pre: 'mode.promoters_pre',
  promoters: 'mode.promoters',
  intervals: 'mode.intervals',
};

export default function TaskDetailPage({ params }: PageProps) {
  return params.id === 'local' ? (
    <Suspense>
      <LocalResultPage />
    </Suspense>
  ) : (
    <TaskDetail id={params.id} />
  );
}

function TaskDetail({ id }: { id: string }) {
  const isExample = id === EXAMPLE_TASK_ID;
  const { t } = useTranslation();
  const [task, setTask] = useState<TaskResponse | null>(null);
  const [progress, setProgress] = useState<TaskProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [previewSlot, setPreviewSlot] = useState<PreviewSlot | null>(null);
  const [rows, setRows] = useState<MotifResult[] | null>(null);
  const [clusterGenes, setClusterGenes] = useState<Record<string, number> | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [received, setReceived] = useState<[number, number] | null>(null);
  // Bumped by "Try again" to fetch the result once more.
  const [attempt, setAttempt] = useState(0);
  const ready = !!task && (task.status === 'completed' || !!task.partial_result_link);

  // The result is read once and shared by the overview and the other views.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setRows(null);
    setRowsFailed(false);
    setReceived(null);
    setClusterGenes(null);
    // Only the rows that can pass the filters come; the full file is in the result archive.
    const text = isExample
      ? fetch(EXAMPLE_RESULT_URL).then((res) => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`)))).then((body) => ({ text: body, clusterGenes: null }))
      : resultsApi.significant(id, (got, total) => !cancelled && setReceived([got, total]));
    // A parse error fails the load too, instead of leaving it loading for ever.
    text
      .then((body) => ({ rows: parsePmetFile(body.text), clusterGenes: body.clusterGenes }))
      .then(
        (got) => {
          if (cancelled) return;
          setClusterGenes(got.clusterGenes);
          setRows(got.rows);
        },
        (error) => {
          console.error('Failed to load the result:', error);
          if (!cancelled) setRowsFailed(true);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [ready, id, isExample, attempt]);

  useEffect(() => {
    fetchTask();
    return () => setPolling(false);
  }, [id]);

  useEffect(() => {
    if (task && (task.status === 'pending' || task.status === 'running')) {
      setPolling(true);
      const tick = () => {
        fetchTask();
        // Pull live stage from the worker's progress.json. Best-effort: 404
        // / parse failure just leaves the previous bar in place.
        taskApi.progress(id).then(setProgress).catch(() => {});
      };
      tick();
      const interval = setInterval(tick, 5000);
      return () => {
        clearInterval(interval);
        setPolling(false);
      };
    } else {
      setProgress(null);
    }
  }, [task?.status, id]);

  const fetchTask = async () => {
    if (isExample) {
      setTask(EXAMPLE_TASK);
      setLoading(false);
      return;
    }
    try {
      const response = await taskApi.get(id);
      setTask(response);
    } catch (error) {
      console.error('Failed to fetch task:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 text-center text-slate-600">
        {t('task.loading')}
      </div>
    );
  }

  if (!task) {
    return (
      <div className="py-16 text-center">
        <p className="text-slate-600">{t('task.not_found')}</p>
        <Link href="/tasks" className="text-primary-700 hover:underline mt-4 inline-block">
          {t('task.back')}
        </Link>
      </div>
    );
  }

  const precomputedInfo = getPrecomputedIndexInfo(task);
  // motif_output.txt may exist for `completed` runs OR for partial states
  // (partial_success / failed-with-output). The backend signals the latter
  // via partial_result_link, so the union covers every case where the
  // viewer + quick-look have something real to show.
  const hasMotifOutput = task.status === 'completed' || !!task.partial_result_link;

  const name = (path: string | null | undefined) => path?.split('/').pop() ?? '';
  const species = humanizeIdentifier(precomputedInfo.species) || name(task.fasta_file);
  const motifs = humanizeIdentifier(precomputedInfo.motifDb) || name(task.meme_file);
  // Only worth a look when something is not simply done.
  const showStages = task.stages?.some((stage) => !['completed', 'precomputed'].includes(stage.state));

  const details = (
        <div className="grid gap-x-12 gap-y-8 border-t border-hairline pt-8 md:grid-cols-2 lg:grid-cols-3">
          <Section title={t('task.section.analysis')}>
            <DataRow label={t('task.analysis.mode')} value={t(MODE_KEYS[task.mode])} />
            <DataRow label={t('task.email')} value={task.email} />
            {task.started_at && task.completed_at ? (
              <DataRow label={t('task.duration')} value={formatDuration(task.started_at, task.completed_at)} />
            ) : (
              task.runtime_estimate && (
                <DataRow
                  label={t('task.analysis.estimated_runtime')}
                  value={formatRuntimeRange(task.runtime_estimate.lower_seconds, task.runtime_estimate.upper_seconds, t)}
                />
              )
            )}
            {task.completed_at && <DataRow label={t('task.completed')} value={formatDate(task.completed_at)} />}
          </Section>

          <Section title={t('task.section.params')}>
            {(
              [
                ['promoter_length', task.mode !== 'intervals' && task.promoter_length != null && `${task.promoter_length} bp`],
                ['max_match', task.max_match],
                ['promoter_num', task.promoter_num],
                ['fimo_threshold', task.fimo_threshold],
                ['ic_threshold', task.ic_threshold],
                ['utr5', task.mode !== 'intervals' && task.utr5],
                ['overlap', task.mode !== 'intervals' && task.promoters_overlap],
              ] as const
            ).map(
              ([key, value]) =>
                value != null && value !== false && value !== '' && <DataRow key={key} label={t(task.mode === 'intervals' && (key === 'max_match' || key === 'promoter_num') ? `task.param.${key}.intervals` : `task.param.${key}`)} value={String(value)} />,
            )}
          </Section>

          {hasInputFiles(task) && (
            <Section title={t('task.section.inputs')}>
              {(
                [
                  ['genes', task.genes_file],
                  ['fasta', task.fasta_file],
                  ['gff3', task.gff3_file],
                  ['meme', task.meme_file],
                ] as const
              ).map(
                ([slot, path]) =>
                  path && (
                    <FileRow key={slot} label={t(task.mode === 'intervals' && (slot === 'genes' || slot === 'fasta') ? `task.file.${slot}.intervals` : `task.file.${slot}`)} path={path} onPreview={() => setPreviewSlot(slot)} previewLabel={t('task.file.preview')} />
                  ),
              )}
              {task.premade_index && <DataRow label={t('task.file.premade')} value={`${species} / ${motifs}`} />}
            </Section>
          )}
        </div>
  );

  return (
    <div className="space-y-10">
      <header>
        <Link href="/tasks" className="text-sm text-slate-600 hover:text-slate-900">
          {t('task.back')}
        </Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-x-4 gap-y-2 break-all text-2xl font-bold tracking-tight md:text-3xl">
              {name(task.genes_file) || task.task_id}
              <TaskStatusBadge status={task.effective_status ?? task.status} />
            </h1>
            <p className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
              <span className="italic">{species}</span>
              <span>{motifs}</span>
              <span>{formatDate(task.created_at)}</span>
              <span className="mono">{task.task_id}</span>
            </p>
          </div>
          {hasMotifOutput && !isExample && (
            <div className="flex flex-wrap gap-3">
              {task.status === 'completed' && (
                <a href={taskApi.downloadResult(task.task_id)} className="btn-secondary">
                  {t('task.download')}
                  {task.result_size_bytes != null && (
                    <span className="ml-1.5 font-normal text-slate-600">{formatBytes(task.result_size_bytes)}</span>
                  )}
                </a>
              )}
            </div>
          )}
        </div>

        {isExample && (
          <div className="mt-6 rounded-lg border border-hairline bg-surface px-4 py-3 text-sm text-slate-600">
            <p className="font-medium text-slate-900">{t('task.example.title')}</p>
            <p className="mt-1">
              {t('task.example.body')}{' '}
              <Link href="/submit?mode=promoters_pre" className="font-medium text-primary-700 hover:underline">{t('task.example.submit')} →</Link>
            </p>
          </div>
        )}

        {task.admin_note && (
          <div className="mt-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">{t('task.admin_note.title')}</p>
            <p className="mt-1 whitespace-pre-wrap">{task.admin_note}</p>
          </div>
        )}

        {polling && (
          <div className="mt-6 max-w-2xl">
            <p className="text-sm text-slate-900">
              {progress?.label ?? t('task.running_msg')}
              {progress?.stage_index && progress?.total_stages ? (
                <span className="mono ml-2 text-slate-600">{progress.stage_index} / {progress.total_stages}</span>
              ) : null}
            </p>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-primary-700 transition-all duration-500 ease-out"
                style={{
                  width: `${progress?.stage_index && progress?.total_stages ? activeStagePercent(progress.stage_index, progress.total_stages) : 5}%`,
                }}
              />
            </div>
          </div>
        )}

        {showStages && (
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {task.stages!.map((stage, idx) => (
              <Fragment key={stage.name}>
                {idx > 0 && <span aria-hidden className="text-slate-400">→</span>}
                <StageBadge stage={stage} t={t} />
              </Fragment>
            ))}
          </div>
        )}
        {task.warnings?.map((warning) => (
          <p key={warning} className="mt-3 text-sm text-amber-700">{warning}</p>
        ))}

        {task.partial_result_link && (
          <div className="mt-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <p className="font-medium">{t('task.partial_available')}</p>
            <p className="mt-1">{t('task.download_partial_help')}</p>
            <a href={task.partial_result_link} download={`${task.task_id}_motif_output.txt`} className="mt-1 inline-block font-medium underline">
              {t('task.download_partial')} {formatBytes(task.partial_result_size_bytes)}
            </a>
          </div>
        )}

        {task.error_message && (
          <details className="mt-6 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
            <summary className="cursor-pointer">
              {summarizeError(task.error_message)} <span className="underline">{t('task.error.show_details')}</span>
            </summary>
            <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{task.error_message}</pre>
          </details>
        )}
      </header>

      {!isExample && <AdminTaskPanel taskId={task.task_id} initialNote={task.admin_note ?? null} />}

      {/* Also shown when only a later stage failed: the result table exists then. */}
      {hasMotifOutput ? (
        <Suspense>
          <ResultWorkspace rows={rows} clusterGenes={clusterGenes} failed={rowsFailed} received={received} onRetry={() => setAttempt((n) => n + 1)} name={name(task.genes_file) || task.task_id} taskId={task.task_id}>
            {details}
          </ResultWorkspace>
        </Suspense>
      ) : (
        details
      )}

      {previewSlot && (
        <FileDrawer
          taskId={task.task_id}
          slot={previewSlot}
          onClose={() => setPreviewSlot(null)}
        />
      )}
    </div>
  );
}

// ---------- helpers ----------

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-4 font-semibold">{title}</h2>
      <dl className="space-y-2.5 text-sm">{children}</dl>
    </section>
  );
}

function DataRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6">
      <dt className="shrink-0 text-slate-600">{label}</dt>
      <dd className="break-words text-right text-slate-900">{value}</dd>
    </div>
  );
}

// Uploaded files can be previewed; the server's own reference data cannot.
function FileRow({ label, path, onPreview, previewLabel }: { label: string; path: string; onPreview: () => void; previewLabel: string }) {
  const name = <span className="mono break-all text-[13px]" title={path}>{path.split('/').pop()}</span>;
  return (
    <DataRow
      label={label}
      value={
        isUserUpload(path) ? (
          <button type="button" onClick={onPreview} title={previewLabel} className="text-right text-primary-700 hover:underline">
            {name}
          </button>
        ) : (
          name
        )
      }
    />
  );
}

function hasInputFiles(t: TaskResponse) {
  return Boolean(
    t.genes_file || t.fasta_file || t.gff3_file || t.meme_file || t.premade_index,
  );
}

function activeStagePercent(stageIndex: number, totalStages: number) {
  if (totalStages <= 0) return 0;
  // Progress JSON is emitted at the start of each stage. Showing stage N/N as
  // 100% would imply the job is done while the final stage is still running,
  // so display the midpoint of the active stage and reserve 100% for terminal
  // completion.
  return Math.min(95, Math.max(5, ((stageIndex - 0.5) / totalStages) * 100));
}

function getPrecomputedIndexInfo(t: TaskResponse) {
  if (t.indexing_species || t.indexing_motif_db) {
    return { species: t.indexing_species || '', motifDb: t.indexing_motif_db || '' };
  }

  const parts = t.premade_index?.split('/') ?? [];
  const idx = parts.indexOf('precomputed_indexes');
  if (idx < 0 || parts.length <= idx + 2) {
    return { species: '', motifDb: '' };
  }
  return { species: parts[idx + 1], motifDb: parts[idx + 2] };
}

function formatDate(dateStr: string) {
  return parseTime(dateStr).toLocaleString();
}

function formatDuration(startStr: string, endStr: string) {
  const ms = parseTime(endStr).getTime() - parseTime(startStr).getTime();
  if (ms < 0) return '—';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

