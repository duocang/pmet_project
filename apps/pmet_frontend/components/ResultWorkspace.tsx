'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import ResultWorkbench, { WorkbenchTab } from './ResultWorkbench';
import TaskResult from './TaskResult';

export type View = 'overview' | WorkbenchTab;
const VIEWS: View[] = ['overview', 'heatmap', 'dots', 'network', 'genes', 'data', 'motifs'];

interface Props {
  /** Null while it loads. */
  rows: MotifResult[] | null;
  failed?: boolean;
  /** Used for the names of downloaded files. */
  name: string;
  /** More of the overview, below the result: parameters, input files. */
  children?: React.ReactNode;
}

/** One result in four views. The view is in the address (?view=heatmap), so each can be linked to. */
export default function ResultWorkspace({ rows, failed, name, children }: Props) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams()?.get('view') as View | null;
  const view: View = asked && VIEWS.includes(asked) ? asked : 'overview';
  const show = (next: View) => router.replace(next === 'overview' ? pathname : `${pathname}?view=${next}`, { scroll: false });

  const labels: Record<View, string> = {
    overview: t('task.tab.overview'),
    heatmap: t('viz.tabs.heatmap'),
    dots: t('viz.tabs.dots'),
    network: t('viz.tabs.network'),
    genes: t('viz.tabs.genes'),
    data: t('viz.tabs.data'),
    motifs: 'Motif',
  };
  const status = (text: string) => <p className="py-16 text-center text-slate-600">{text}</p>;
  const body = failed ? status(t('task.result.failed')) : !rows ? status(t('task.result.loading')) : null;

  return (
    <div>
      <div role="tablist" className="flex flex-wrap gap-x-8 border-b border-hairline text-sm">
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => show(v)}
            className={`-mb-px border-b-2 py-3 ${view === v ? 'border-primary-700 font-semibold text-slate-900' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {labels[v]}
          </button>
        ))}
      </div>
      <div className="pt-6">
        {view === 'overview' ? (
          <div className="space-y-10">
            {body ?? <TaskResult rows={rows!} onShowAll={() => show('data')} />}
            {children}
          </div>
        ) : (
          body ?? <ResultWorkbench rows={rows!} name={name} tab={view} />
        )}
      </div>
    </div>
  );
}
