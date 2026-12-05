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
  failed?: boolean;
  /** Used for the names of downloaded files. */
  name: string;
  /** The task on the server, whose index the site positions are read from; none for a local file. */
  taskId?: string;
  /** More of the overview, below the result: parameters, input files. */
  children?: React.ReactNode;
}

/** One result in four views. The view is in the address (?view=heatmap), so each can be linked to. */
export default function ResultWorkspace({ rows, failed, name, taskId, children }: Props) {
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
      if (tab) setLine({ left: tab.offsetLeft, width: tab.offsetWidth });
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
  const status = (text: string) => <p className="py-16 text-center text-slate-600">{text}</p>;
  const body = failed ? status(t('task.result.failed')) : !rows ? status(t('task.result.loading')) : null;

  return (
    <div>
      <div ref={bar} role="tablist" className="relative flex flex-wrap gap-x-8 border-b border-hairline text-sm">
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => show(v)}
            className={`py-3 transition-colors duration-300 ${view === v ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'}`}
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
            className="tab-line absolute -bottom-px h-0.5 rounded-full bg-primary-700"
            style={{ transform: `translateX(${line.left}px)`, width: line.width }}
          />
        )}
      </div>
      <div key={view} className="view-in pt-6">
        {view === 'overview' ? (
          <div className="space-y-10">
            {body ?? <TaskResult rows={rows!} onShowAll={() => show('data')} />}
            {children}
          </div>
        ) : (
          body ?? <ResultWorkbench rows={rows!} name={name} tab={view} taskId={taskId} />
        )}
      </div>
    </div>
  );
}
