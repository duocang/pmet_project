'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { rememberResult } from '@/lib/lastResult';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import ResultWorkbench, { WorkbenchTab } from './ResultWorkbench';
import TaskResult from './TaskResult';

export type View = 'overview' | WorkbenchTab;
const ALL_VIEWS: View[] = ['overview', 'heatmap', 'dots', 'network', 'genes', 'sites', 'data', 'motifs'];

interface Props {
  /** Null while it loads. */
  rows: MotifResult[] | null;
  /** Genes of each cluster over all its rows, when `rows` are only the ones that can pass the filters. */
  clusterGenes?: Record<string, number> | null;
  failed?: boolean;
  /** Bytes of the result downloaded so far, and of all of it (0 when unknown). */
  received?: [number, number] | null;
  onRetry?: () => void;
  /** Used for the names of downloaded files. */
  name: string;
  /** The task on the server, whose index the site positions are read from; none for a local file. */
  taskId?: string;
  /** More of the overview, below the result: parameters, input files. */
  children?: React.ReactNode;
}

/** One result in four views. The view is in the address (?view=heatmap), so each can be linked to. */
export default function ResultWorkspace({ rows, clusterGenes, failed, received, onRetry, name, taskId, children }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams()?.get('view') as View | null;
  // Site positions come from the server's index, which a local file does not have.
  const VIEWS = taskId ? ALL_VIEWS : ALL_VIEWS.filter((v) => v !== 'sites');
  const view: View = asked && VIEWS.includes(asked) ? asked : 'overview';
  // In a transition, the current view stays on screen while a heavy one (the network layout) is worked out.
  const [, startTransition] = useTransition();
  const show = (next: View) =>
    startTransition(() => router.replace(next === 'overview' ? pathname : `${pathname}?view=${next}`, { scroll: false }));

  // So that "Results" in the navigation comes back here, to this view.
  useEffect(() => rememberResult(view === 'overview' ? pathname : `${pathname}?view=${view}`), [pathname, view]);

  // The underline slides from the old tab to the new one.
  const bar = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const tab = bar.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (tab) {
        setLine({ left: tab.offsetLeft, width: tab.offsetWidth });
        // Bring the tab into view when the row scrolls sideways; the page itself stays put.
        const row = bar.current!;
        if (tab.offsetLeft < row.scrollLeft) row.scrollTo({ left: tab.offsetLeft - 16, behavior: 'smooth' });
        else if (tab.offsetLeft + tab.offsetWidth > row.scrollLeft + row.clientWidth)
          row.scrollTo({ left: tab.offsetLeft + tab.offsetWidth - row.clientWidth + 16, behavior: 'smooth' });
      }
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [view]);

  const labels: Record<View, string> = {
    overview: t('task.tab.overview'),
    heatmap: t('viz.tabs.heatmap'),
    dots: t('viz.tabs.dots'),
    network: t('viz.tabs.network'),
    genes: t('viz.tabs.genes'),
    sites: t('viz.tabs.sites'),
    data: t('viz.tabs.data'),
    motifs: 'Motif',
  };
  const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
  const body = failed ? (
    <div className="py-16 text-center text-slate-600">
      <p>{t('task.result.failed')}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary mt-4 px-4 py-1.5 text-sm">
          {t('task.result.retry')}
        </button>
      )}
    </div>
  ) : !rows ? (
    <div className="py-16 text-center text-slate-600">
      <p>{t('task.result.loading')}</p>
      {received && received[0] > 0 && (
        <div className="mx-auto mt-4 w-64">
          {received[1] > 0 && (
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
              <i className="block h-1.5 rounded-full bg-primary-700 transition-[width] duration-300" style={{ width: `${Math.min(100, (100 * received[0]) / received[1])}%` }} />
            </div>
          )}
          <p className="mono mt-2 text-xs text-slate-500">
            {received[1] > 0 ? `${mb(Math.min(received[0], received[1]))} / ${mb(received[1])} MB` : `${mb(received[0])} MB`}
          </p>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div>
      {/* One row: on a phone it scrolls sideways instead of wrapping, so the underline stays under its tab. */}
      <div
        ref={bar}
        role="tablist"
        className="relative flex gap-x-6 overflow-x-auto overflow-y-hidden border-b border-hairline text-sm [scrollbar-width:none] sm:gap-x-8 [&::-webkit-scrollbar]:hidden"
      >
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => show(v)}
            className={`shrink-0 whitespace-nowrap py-3 transition-colors duration-300 ${view === v ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {/* Bold without a jump: the bold width is always reserved. */}
            <span className="grid">
              <span className={`col-start-1 row-start-1 ${view === v ? 'font-semibold' : 'invisible font-semibold'}`} aria-hidden={view !== v}>{labels[v]}</span>
              <span className={`col-start-1 row-start-1 ${view === v ? 'invisible' : ''}`} aria-hidden={view === v}>{labels[v]}</span>
            </span>
          </button>
        ))}
        {line && (
          <span
            aria-hidden="true"
            className="tab-line absolute bottom-0 h-0.5 rounded-full bg-primary-700"
            style={{ transform: `translateX(${line.left}px)`, width: line.width }}
          />
        )}
      </div>
      <div key={view} className="view-in pt-6">
        {view === 'overview' ? (
          <div className="space-y-10">
            {body ?? <TaskResult rows={rows!} clusterGenes={clusterGenes} onShowAll={() => show('data')} />}
            {children}
          </div>
        ) : (
          body ?? <ResultWorkbench rows={rows!} clusterGenes={clusterGenes} name={name} tab={view} taskId={taskId} />
        )}
      </div>
    </div>
  );
}
