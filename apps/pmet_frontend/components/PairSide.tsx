'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';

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
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [open]);
  const strongest = Math.max(...rows.map((r) => logP(r.p_adj_bonf)), 1);

  if (open) {
    const related = rows.filter((r) => sameMotif(r, open)).slice(0, 8);
    const save = () => {
      const url = URL.createObjectURL(new Blob([open.genes.join('\n') + '\n'], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${open.cluster}_${open.motif1}_${open.motif2}_genes.txt`;
      a.click();
      URL.revokeObjectURL(url);
    };
    return (
      <aside className="min-w-0">
        <button type="button" onClick={() => onOpen(null)} className="text-sm text-slate-600 hover:text-slate-900">
          ← {t('viz.side.back')}
        </button>
        <h3 className="mono mt-3 break-words text-xl font-semibold text-slate-900">
          {open.motif1} × {open.motif2}
        </h3>
        <p className="mt-1 flex items-center gap-2 text-xs text-slate-600">
          <i className="h-2 w-2 rounded-sm" style={{ background: colourOf(open.cluster) }} />
          {open.cluster}
        </p>
        <dl className="mt-4 grid grid-cols-3 overflow-hidden rounded-lg border border-hairline bg-hairline text-sm [&>div]:bg-surface [&>div]:px-4 [&>div]:py-3 gap-px">
          <div>
            <dd className="mono text-2xl font-semibold text-slate-900">{open.gene_num}</dd>
            <dt className="text-xs text-slate-600">{t('viz.side.genes').replace('{n}', String(open.cluster_genes))}</dt>
          </div>
          <div>
            <dd className="mono text-2xl font-semibold text-slate-900">{((100 * open.gene_num) / open.cluster_genes).toFixed(1)}%</dd>
            <dt className="text-xs text-slate-600">{t('viz.side.share')}</dt>
          </div>
          <div>
            <dd className="mono text-2xl font-semibold text-slate-900">{open.p_adj_bonf.toExponential(1)}</dd>
            <dt className="text-xs text-slate-600">p.adj (Bonferroni)</dt>
          </div>
        </dl>
        <div className="mt-6 flex items-center justify-between gap-4">
          <h4 className="text-sm font-semibold text-slate-900">{t('viz.side.gene_list')}</h4>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(open.genes.join('\n')).then(() => setCopied(true))}
              className="btn-secondary px-3 py-1 text-xs"
            >
              {t(copied ? 'viz.panel.copied' : 'viz.panel.copy')}
            </button>
            <button type="button" onClick={save} className="btn-secondary px-3 py-1 text-xs">{t('viz.side.save')}</button>
          </span>
        </div>
        <ul className="mono mt-3 grid max-h-60 grid-cols-2 gap-x-4 gap-y-1.5 overflow-y-auto text-[13px] text-slate-700 sm:grid-cols-3 xl:grid-cols-4">
          {open.genes.map((gene) => (
            <li key={gene} className="truncate" title={gene}>{gene}</li>
          ))}
        </ul>
        {related.length > 0 && (
          <>
            <h4 className="mt-6 text-sm font-semibold text-slate-900">
              {t('viz.side.related').replace('{a}', open.motif1).replace('{b}', open.motif2)}
            </h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {related.map((r) => (
                <button
                  key={`${r.cluster}${r.motif_pair}`}
                  type="button"
                  onClick={() => onOpen(r)}
                  onPointerEnter={() => onHover(r)}
                  onPointerLeave={() => onHover(null)}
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

  return (
    <aside className="min-w-0">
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
    </aside>
  );
}
