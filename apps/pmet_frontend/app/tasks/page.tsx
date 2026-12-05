'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import OpenResultFile from '@/components/OpenResultFile';
import { adminApi, errorDetail, taskApi } from '@/lib/api';
import { TaskMode, TaskResponse, TaskStatus } from '@/lib/types';
import StartView from '@/components/StartView';
import TaskRow from '@/components/TaskRow';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@/lib/i18n';
import { parseTime } from '@/lib/runtime';
import { useAdminStore } from '@/lib/adminStore';

// Search ?q= survives navigating away and back so results don't vanish on
// tab switch. A query that contains '@' is treated as an email (exact
// match); otherwise it's a task_id filter. The API requires a full task ID
// from anonymous callers; admins may search by substring and may list
// everything without a query.
function parseQuery(raw: string): { email?: string; task_id?: string } {
  const q = raw.trim();
  if (!q) return {};
  return q.includes('@') ? { email: q } : { task_id: q };
}

const STORAGE_KEY = 'pmet:tasks:lastQuery';

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="py-12 text-slate-600">Loading…</div>}>
      <TasksPageInner />
    </Suspense>
  );
}

function TasksPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useTranslation();

  const urlQuery = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(urlQuery);
  const [tasks, setTasks] = useState<TaskResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const isAdmin = useAdminStore((s) => s.isAdmin);
  const adminChecked = useAdminStore((s) => s.checked);

  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');

  // Admin-only filters
  const [modeFilter, setModeFilter] = useState<TaskMode | 'all'>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  // Admin sessions live in API memory, so a restart or logout elsewhere can
  // leave this tab thinking it is still admin. A filtered list request still
  // answers 200 as anonymous then, so ask the server rather than wait for a 401.
  const dropExpiredAdmin = useCallback(async () => {
    const me = await adminApi.me().catch(() => null);
    if (!me || me.is_admin) return false;
    setTasks([]);
    useAdminStore.getState().setStatus(false, me.submissions_paused);
    return true;
  }, []);

  // Restore last search if URL has none (covers navbar tab clicks).
  useEffect(() => {
    if (urlQuery) return;
    if (typeof window === 'undefined') return;
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    if (saved) router.replace(`/tasks?q=${encodeURIComponent(saved)}`);
  }, [urlQuery, router]);

  const fetchTasks = useCallback(
    async (q: string, showLoading = true) => {
      const filter = parseQuery(q);
      // Non-admins must enter a query first — search is the access gate.
      // Admins see all tasks, even with no query, and rely on the filter
      // controls to narrow.
      if (!isAdmin && !filter.email && !filter.task_id) {
        setTasks([]);
        return;
      }
      if (showLoading) setLoading(true);
      try {
        const response = await taskApi.list(filter, 200);
        if (isAdmin && (await dropExpiredAdmin())) return;
        setTasks(response.tasks);
      } catch (error) {
        if (isAdmin) await dropExpiredAdmin();
        console.error('Failed to fetch tasks:', error);
      } finally {
        if (showLoading) setLoading(false);
      }
    },
    [isAdmin, dropExpiredAdmin],
  );

  useEffect(() => {
    setSearchInput(urlQuery);
    if (!adminChecked) return; // still detecting; avoid double-fetch
    fetchTasks(urlQuery);
  }, [urlQuery, fetchTasks, adminChecked]);

  // Poll while pending/running tasks are visible.
  useEffect(() => {
    if (!adminChecked) return;
    if (!isAdmin && !urlQuery) return;
    if (!tasks.some((task) => task.status === 'pending' || task.status === 'running')) {
      return;
    }
    const interval = setInterval(() => fetchTasks(urlQuery, false), 5000);
    return () => clearInterval(interval);
  }, [tasks, urlQuery, fetchTasks, isAdmin, adminChecked]);

  // A search typed here that finds a single task opens it: most people have one.
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current || loading || isAdmin) return;
    typed.current = false;
    if (tasks.length === 1) router.replace(`/tasks/${tasks[0].task_id}`);
  }, [tasks, loading, isAdmin, router]);

  const handleSearch = () => {
    typed.current = true;
    const q = searchInput.trim();
    if (typeof window !== 'undefined') {
      if (q) window.sessionStorage.setItem(STORAGE_KEY, q);
      else window.sessionStorage.removeItem(STORAGE_KEY);
    }
    // An unchanged query leaves the URL as it is, so refetch explicitly.
    if (q === urlQuery.trim()) fetchTasks(urlQuery);
    else router.push(q ? `/tasks?q=${encodeURIComponent(q)}` : '/tasks');
  };

  // Mode and date are admin-only controls, so their values must not apply to
  // others. All filtering is client-side: the list holds 200 tasks at most.
  const matching = useMemo(() => {
    if (!isAdmin) return tasks;
    return tasks.filter((task) => {
      if (modeFilter !== 'all' && task.mode !== modeFilter) return false;
      const created = parseTime(task.created_at).getTime();
      // Both days are included.
      if (dateFrom && created < new Date(dateFrom).getTime()) return false;
      return !(dateTo && created > new Date(`${dateTo}T23:59:59`).getTime());
    });
  }, [tasks, isAdmin, modeFilter, dateFrom, dateTo]);

  // One tab per status that occurs. A tab whose last task changed status stays while it is open.
  const tabs = (['all', 'pending', 'running', 'completed', 'failed', 'cancelled'] as const)
    .map((id) => ({ id, count: id === 'all' ? matching.length : matching.filter((task) => task.status === id).length }))
    .filter(({ id, count }) => id === 'all' || count > 0 || id === statusFilter);
  const filteredTasks = statusFilter === 'all' ? matching : matching.filter((task) => task.status === statusFilter);

  const handleCancel = async (taskId: string) => {
    const reason = window.prompt(t('admin.cancel.prompt')) ?? undefined;
    // null = user cancelled the dialog → don't proceed; '' = pressed OK with
    // empty input → use default email body.
    if (reason === undefined && reason !== null) return;
    if (reason === null) return;
    try {
      await taskApi.cancel(taskId, reason);
      fetchTasks(urlQuery, false);
    } catch (e: any) {
      await dropExpiredAdmin();
      alert(errorDetail(e) ?? t('admin.cancel.error'));
    }
  };

  const showEmpty =
    !isAdmin && !urlQuery; // non-admin with no query → please-search prompt

  const search = (
    <>
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          handleSearch();
        }}
      >
        <input
          type="text"
          className="input-field flex-1"
          placeholder={t('tasks.search.placeholder')}
          aria-label={t('tasks.search.button')}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={!isAdmin && !searchInput.trim()}>
          {t('tasks.search.button')}
        </button>
      </form>
      {/* The list belongs to ?q=, not to what is being typed. */}
      {urlQuery && searchInput.trim() !== urlQuery && <p className="mt-2 text-xs text-amber-700">{t('tasks.search.stale_hint')}</p>}
    </>
  );

  if (showEmpty) {
    return (
      <StartView title={t('tasks.title')} intro={t('tasks.search.label')}>
        <div className="card py-10 text-left sm:px-10">{search}</div>
        <div className="mt-4 grid gap-4 text-left sm:grid-cols-2">
          <div className="card flex items-center justify-between gap-4 !py-4">
            <div>
              <p className="font-medium text-slate-900">{t('results.open_local')}</p>
              <p className="mt-0.5 text-xs text-slate-600">{t('results.open_local.hint')}</p>
            </div>
            <OpenResultFile className="btn-secondary shrink-0 whitespace-nowrap px-3 py-1.5 text-xs" label={t('results.choose')} />
          </div>
          <Link href="/tasks/example" className="card group flex items-center justify-between gap-4 !py-4 hover:border-primary-700">
            <div>
              <p className="font-medium text-slate-900">{t('results.example')}</p>
              <p className="mt-0.5 text-xs text-slate-600">{t('results.example.hint')}</p>
            </div>
            <span className="text-primary-700 transition-transform group-hover:translate-x-0.5">→</span>
          </Link>
        </div>
        <p className="mt-6 text-sm">
          <Link href="/submit" className="text-slate-600 hover:text-slate-900 hover:underline">{t('tasks.new')} →</Link>
        </p>
      </StartView>
    );
  }

  return (
    <div>
      <header className="mb-8 flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="page-title">{isAdmin ? t('tasks.title.admin') : t('tasks.title')}</h1>
          <p className="mt-2 text-slate-600">{t(isAdmin ? 'tasks.search.label.admin' : 'tasks.search.label')}</p>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <OpenResultFile className="btn-secondary" label={t('results.open_local')} />
          <button onClick={() => router.push('/submit')} className="btn-secondary">{t('tasks.new')}</button>
        </div>
      </header>

      <div className="max-w-2xl">{search}</div>

      {isAdmin && (
        <div className="mt-5 grid max-w-2xl gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-600">
            {t('tasks.filter.mode')}
            <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value as TaskMode | 'all')} className="select-field mt-1">
              <option value="all">{t('tasks.filter.all')}</option>
              <option value="promoters_pre">{t('mode.promoters_pre')}</option>
              <option value="promoters">{t('mode.promoters')}</option>
              <option value="intervals">{t('mode.intervals')}</option>
            </select>
          </label>
          <label className="text-xs text-slate-600">
            {t('tasks.filter.from')}
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="input-field mt-1" />
          </label>
          <label className="text-xs text-slate-600">
            {t('tasks.filter.to')}
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="input-field mt-1" />
          </label>
        </div>
      )}

      {tasks.length > 0 && (
        <div className="mt-8 flex flex-wrap items-center gap-x-6 border-b border-hairline text-sm">
          {tabs.map(({ id, count }) => (
            <button
              key={id}
              type="button"
              aria-pressed={statusFilter === id}
              onClick={() => setStatusFilter(id)}
              className={`-mb-px border-b-2 py-3 ${
                statusFilter === id ? 'border-primary-700 font-medium text-primary-700' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t(id === 'all' ? 'tasks.filter.all' : `tasks.status.${id}`)} <span className="mono text-xs">({count})</span>
            </button>
          ))}
          {urlQuery && (
            <p className="ml-auto py-2 text-xs text-slate-600">
              {t('tasks.results_for')} <span className="mono text-slate-900">{urlQuery}</span>
            </p>
          )}
        </div>
      )}

      {loading || filteredTasks.length === 0 ? (
        <p className="py-16 text-center text-slate-600">
          {loading
            ? t('tasks.empty.loading')
            : urlQuery && tasks.length === 0
              ? `${t('tasks.empty.none_prefix')} ${urlQuery}`
              : t('tasks.empty.admin_no_match')}
        </p>
      ) : (
        <div className="relative mt-5 overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('tasks.col.id')}</th>
                <th>{t('submit.upload.label.gene_list')}</th>
                <th>{t('tasks.filter.mode')}</th>
                <th>{t('tasks.col.reference')}</th>
                <th>{t('tasks.col.created')}</th>
                <th>{t('tasks.filter.status')}</th>
                <th><span className="sr-only">{t('tasks.col.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {filteredTasks.map((task) => (
                <TaskRow
                  key={task.task_id}
                  task={task}
                  showEmail={isAdmin}
                  onCancel={isAdmin ? () => handleCancel(task.task_id) : undefined}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
