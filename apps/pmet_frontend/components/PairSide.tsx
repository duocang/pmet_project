'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import { useShowOnPhone } from '@/lib/useShowOnPhone';

interface Props {
  /** The significant pairs beside the heatmap, strongest first. */
  rows: MotifResult[];
  /** The pair shown in detail; null shows the list. */
  open: MotifResult | null;
  colourOf: (cluster: string) => string | undefined;
  onOpen: (row: MotifResult | null) => void;
  onHover: (row: MotifResult | null) => void;
}

const logP = (p: number) => -Math.log10(Math.max(p, 1e-300));
const sameMotif = (a: MotifResult, b: MotifResult) =>
  a !== b && [a.motif1, a.motif2].some((m) => m === b.motif1 || m === b.motif2);

/** Beside a single heatmap: its pairs as a list, or one pair with its genes. */
export default function PairSide({ rows, open, colourOf, onOpen, onHover }: Props) {
  const { t } = useTranslation();
  const strongest = Math.max(...rows.map((r) => logP(r.p_adj_bonf)), 1);
  const box = useShowOnPhone<HTMLDivElement>(open);

  if (open)
    return (
      <div ref={box} className="min-w-0 scroll-mt-20">
        <PairDetail pair={open} rows={rows} colourOf={colourOf} onOpen={onOpen} onHover={onHover} onBack={() => onOpen(null)} />
      </div>
    );

  return (
    <aside className="min-w-0">
      <dl className="mb-5 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline text-sm [&>div]:min-w-0 [&>div]:bg-surface [&>div]:px-3 [&>div]:py-2.5">
        <div>
          <dd className="mono text-lg font-semibold text-slate-900">{rows.length}</dd>
          <dt className="text-[11px] leading-snug text-slate-600">{t('viz.side.stat.pairs')}</dt>
        </div>
        <div>
          <dd className="mono text-lg font-semibold text-slate-900">{new Set(rows.flatMap((r) => [r.motif1, r.motif2])).size}</dd>
          <dt className="text-[11px] leading-snug text-slate-600">{t('viz.side.stat.motifs')}</dt>
        </div>
        <div>
          <dd className="mono whitespace-nowrap text-lg font-semibold text-slate-900">{rows.length ? Math.max(...rows.map((r) => (100 * r.gene_num) / r.cluster_genes)).toFixed(1) : '–'}%</dd>
          <dt className="text-[11px] leading-snug text-slate-600">{t('viz.side.stat.share')}</dt>
        </div>
      </dl>
      <h3 className="text-sm font-semibold text-slate-900">
        {t('viz.side.title')} <span className="font-normal text-slate-500">{t('viz.side.sorted')}</span>
      </h3>
      <table className="data-table mt-2 text-[13px]">
        <thead>
          <tr>
            <th className="!px-0">{t('task.result.pair')}</th>
            <th className="text-right">{t('viz.data.col.genes')}</th>
            <th className="hidden sm:table-cell" aria-label={t('viz.side.strength')} />
            <th className="!pr-0 text-right">p.adj</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={`${r.cluster}${r.motif_pair}`}
              onClick={() => onOpen(r)}
              onPointerEnter={() => onHover(r)}
              onPointerLeave={() => onHover(null)}
              className="cursor-pointer hover:bg-slate-100"
            >
              <td className="mono !px-0 !py-2 text-slate-900">
                <i className="mr-2.5 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(r.cluster) }} />
                {r.motif1} × {r.motif2}
              </td>
              <td className="mono whitespace-nowrap !py-2 text-right">
                {r.gene_num}
                <span className="text-slate-500"> / {r.cluster_genes}</span>
              </td>
              <td className="hidden w-32 !py-2 sm:table-cell">
                <i
                  className="block h-1.5 rounded-full"
                  style={{ width: `${(100 * logP(r.p_adj_bonf)) / strongest}%`, background: colourOf(r.cluster) }}
                />
              </td>
              <td className="mono whitespace-nowrap !py-2 !pr-0 text-right">{r.p_adj_bonf.toExponential(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-slate-500">{t('viz.side.hint')}</p>
    </aside>
  );
}

interface DetailProps {
  pair: MotifResult;
  /** Where to look for other pairs with one of its motifs. */
  rows: MotifResult[];
  colourOf: (cluster: string) => string | undefined;
  onOpen: (row: MotifResult) => void;
  onHover?: (row: MotifResult | null) => void;
  onBack: () => void;
  backLabel?: string;
}

/** One motif pair: its numbers, its genes to copy or save, and the pairs that share a motif with it. */
export function PairDetail({ pair, rows, colourOf, onOpen, onHover, onBack, backLabel }: DetailProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [pair]);
  const related = rows.filter((r) => r.cluster === pair.cluster && sameMotif(r, pair)).sort((a, b) => a.p_adj_bonf - b.p_adj_bonf).slice(0, 8);
  const save = () => {
    const url = URL.createObjectURL(new Blob([pair.genes.join('\n') + '\n'], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pair.cluster}_${pair.motif1}_${pair.motif2}_genes.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <aside className="min-w-0">
      <button type="button" onClick={onBack} className="text-sm text-slate-600 hover:text-slate-900">
        ← {backLabel ?? t('viz.side.back')}
      </button>
      <h3 className="mono mt-3 break-words text-xl font-semibold text-slate-900">
        {pair.motif1} × {pair.motif2}
      </h3>
      <p className="mt-1 flex items-center gap-2 text-xs text-slate-600">
        <i className="h-2 w-2 rounded-sm" style={{ background: colourOf(pair.cluster) }} />
        {pair.cluster}
      </p>
      <dl className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline text-sm [&>div]:min-w-0 [&>div]:bg-surface [&>div]:px-3 [&>div]:py-2.5">
        <div>
          <dd className="mono whitespace-nowrap text-lg font-semibold text-slate-900">{pair.gene_num}<span className="text-xs font-normal text-slate-500"> / {pair.cluster_genes}</span></dd>
          <dt className="text-[11px] leading-snug text-slate-600">{t('viz.side.genes.short')}</dt>
        </div>
        <div>
          <dd className="mono whitespace-nowrap text-lg font-semibold text-slate-900">{((100 * pair.gene_num) / pair.cluster_genes).toFixed(1)}%</dd>
          <dt className="text-[11px] leading-snug text-slate-600">{t('viz.side.share')}</dt>
        </div>
        <div>
          <dd className="mono whitespace-nowrap text-lg font-semibold text-slate-900">{pair.p_adj_bonf.toExponential(1)}</dd>
          <dt className="text-[11px] leading-snug text-slate-600">p.adj (Bonferroni)</dt>
        </div>
      </dl>
      <div className="mt-6 flex items-center justify-between gap-4">
        <h4 className="text-sm font-semibold text-slate-900">
          {t('viz.side.gene_list')} <span className="font-normal text-slate-500">{pair.genes.length}</span>
        </h4>
        <span className="flex gap-2">
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(pair.genes.join('\n')).then(() => setCopied(true))}
            className="btn-secondary px-3 py-1 text-xs"
          >
            {t(copied ? 'viz.panel.copied' : 'viz.panel.copy')}
          </button>
          <button type="button" onClick={save} className="btn-secondary px-3 py-1 text-xs">{t('viz.side.save')}</button>
        </span>
      </div>
      <ul className="mono mt-3 grid max-h-56 grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-4 gap-y-1.5 overflow-y-auto pb-3 text-[13px] text-slate-700 [mask-image:linear-gradient(to_bottom,black_85%,transparent)]">
        {pair.genes.map((gene) => (
          <li key={gene} className="truncate" title={gene}>{gene}</li>
        ))}
      </ul>
      {related.length > 0 && (
        <>
          <h4 className="mt-6 text-sm font-semibold text-slate-900">
            {t('viz.side.related').replace('{a}', pair.motif1).replace('{b}', pair.motif2)}
          </h4>
          <div className="mt-2 flex flex-wrap gap-2">
            {related.map((r) => (
              <button
                key={`${r.cluster}${r.motif_pair}`}
                type="button"
                onClick={() => onOpen(r)}
                onPointerEnter={() => onHover?.(r)}
                onPointerLeave={() => onHover?.(null)}
                className="mono rounded-full border border-hairline bg-surface px-3 py-1 text-xs text-slate-700 hover:border-primary-700"
              >
                {r.motif1} × {r.motif2} <span className="text-slate-500">{r.p_adj_bonf.toExponential(1)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
