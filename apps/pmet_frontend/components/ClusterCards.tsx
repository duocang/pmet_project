'use client';

import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';

/** What the heatmap tab shows: every cluster side by side, all in one, or a single cluster. */
export type ClusterView = { kind: 'split' } | { kind: 'merged' } | { kind: 'one'; cluster: string };

const THUMB_MOTIFS = 6; // few enough that the triangle reads at a glance
const logP = (p: number) => -Math.log10(Math.max(p, 1e-300));

/** A small triangle of the strongest motifs of some rows; several clusters in one cell are drawn as overlap. */
function Thumb({ rows, colourOf, overlap }: { rows: MotifResult[]; colourOf: (c: string) => string; overlap: string }) {
  const size = 10; // in drawing units: the drawing is scaled to fill its square
  const score = new Map<string, number>();
  for (const r of rows) for (const m of [r.motif1, r.motif2]) score.set(m, (score.get(m) ?? 0) + logP(r.p_adj_bonf));
  const motifs = [...score.keys()].sort((a, b) => score.get(b)! - score.get(a)!).slice(0, THUMB_MOTIFS);
  const at = new Map(motifs.map((m, i) => [m, i]));
  const cells = new Map<string, { clusters: Set<string>; best: number }>();
  for (const r of rows) {
    const a = at.get(r.motif1);
    const b = at.get(r.motif2);
    if (a === undefined || b === undefined || a === b) continue;
    const key = `${Math.max(a, b)},${Math.min(a, b)}`;
    const cell = cells.get(key) ?? { clusters: new Set<string>(), best: 0 };
    cell.clusters.add(r.cluster);
    cell.best = Math.max(cell.best, logP(r.p_adj_bonf));
    cells.set(key, cell);
  }
  const top = Math.max(1, ...[...cells.values()].map((c) => c.best));
  // The lower triangle, as on the heatmap itself, scaled to fill its square.
  const n = THUMB_MOTIFS;
  const side = (n - 1) * size;
  const rects = [];
  for (let row = 1; row < n; row++) {
    for (let col = 0; col < row; col++) {
      const cell = cells.get(`${row},${col}`);
      rects.push(
        <rect
          key={`${row},${col}`}
          x={col * size + 0.75}
          y={(row - 1) * size + 0.75}
          width={size - 1.5}
          height={size - 1.5}
          rx="1.5"
          fill={cell ? (cell.clusters.size > 1 ? overlap : colourOf([...cell.clusters][0])) : 'var(--heat-line)'}
          fillOpacity={cell ? 0.35 + (0.65 * cell.best) / top : 0.6}
        />,
      );
    }
  }
  return (
    <svg viewBox={`0 0 ${side} ${side}`} aria-hidden="true" className="block aspect-square w-full">
      {rects}
    </svg>
  );
}

interface Props {
  clusters: string[];
  rows: Record<string, MotifResult[]>;
  view: ClusterView;
  onChange: (view: ClusterView) => void;
  colourOf: (cluster: string) => string;
  overlap: string;
}

/** One card per way of looking, each with a thumbnail of what it will show. */
export default function ClusterCards({ clusters, rows, view, onChange, colourOf, overlap }: Props) {
  const { t } = useTranslation();
  const all = clusters.flatMap((c) => rows[c] ?? []);
  const card = (on: boolean) =>
    `flex min-w-0 shrink-0 flex-col sm:w-[90px] rounded-lg border bg-surface p-2 text-left transition-[border-color,box-shadow] ${
      on ? 'border-primary-700 shadow-[inset_0_0_0_1px_rgb(var(--primary-700))]' : 'border-hairline hover:border-slate-400'
    }`;
  // One line: a name, and for a single cluster how many pairs it has.
  const head = (title: React.ReactNode, count?: number) => (
    <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-900">
      {title}
      {count !== undefined && <span className="ml-auto pl-1 text-xs font-normal text-slate-500">{count}</span>}
    </span>
  );

  if (clusters.length > 8) {
    // Cards would not fit in a row: a plain list instead.
    const value = view.kind === 'one' ? view.cluster : view.kind;
    return (
      <select
        className="select-field w-auto py-1.5 text-sm"
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === 'split' || v === 'merged' ? { kind: v } : { kind: 'one', cluster: v });
        }}
      >
        <option value="split">{t('viz.card.split')}</option>
        <option value="merged">{t('viz.card.merged')}</option>
        {clusters.map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
    );
  }

  return (
    <div
      // On a phone the cards wrap, three to a row; wider screens keep them in one row.
      className="-mx-1 grid grid-cols-3 gap-2 px-1 pb-1 sm:flex sm:overflow-x-auto"
      role="group" aria-label={t('viz.filter.cluster')}>
      <button type="button" aria-pressed={view.kind === 'split'} onClick={() => onChange({ kind: 'split' })} className={card(view.kind === 'split')}>
        {head(<span className="truncate" title={t('viz.card.split')}>{t('viz.card.split')}</span>)}
        {/* Two triangles side by side say it: one picture per cluster. */}
        <span className="mx-auto mt-2 flex gap-1.5">
          {clusters.slice(0, 2).map((c) => (
            <span key={c} className="w-[30px]">
              <Thumb rows={rows[c] ?? []} colourOf={colourOf} overlap={overlap} />
            </span>
          ))}
        </span>
      </button>
      <button type="button" aria-pressed={view.kind === 'merged'} onClick={() => onChange({ kind: 'merged' })} className={card(view.kind === 'merged')}>
        {head(<span className="truncate" title={t('viz.card.merged')}>{t('viz.card.merged')}</span>)}
        <span className="mx-auto mt-2 w-[30px]"><Thumb rows={all} colourOf={colourOf} overlap={overlap} /></span>
      </button>
      {clusters.map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={view.kind === 'one' && view.cluster === c}
          onClick={() => onChange({ kind: 'one', cluster: c })}
          className={card(view.kind === 'one' && view.cluster === c)}
        >
          {head(
            <>
              <i className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colourOf(c) }} />
              <span className="min-w-0 truncate" title={c}>{c}</span>
            </>,
          )}
          <span className="mx-auto mt-2 w-[30px]"><Thumb rows={rows[c] ?? []} colourOf={colourOf} overlap={overlap} /></span>
        </button>
      ))}
    </div>
  );
}
