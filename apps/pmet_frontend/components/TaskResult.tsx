'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { resultsApi } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { buildHeatmap, clusterColours, Entry, fills, overlapColour } from '@/lib/pairHeatmap';
import { MotifResult, parsePmetFile } from '@/lib/pmetFile';
import { processPmetResult } from '@/lib/pmetSelection';
import { useDark } from '@/lib/theme';
import PairHeatmap, { Cell, cellIndex } from './PairHeatmap';
import PairPanel from './PairPanel';

const TOP = 12;
const P_LIMIT = 0.05;

/** What a task found: all clusters in one heatmap, and its strongest motif pairs. */
export default function TaskResult({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const theme = useDark() ? 'dark' : 'light';
  const [rows, setRows] = useState<MotifResult[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hovered, setHovered] = useState<Cell | null>(null);
  const [open, setOpen] = useState<{ motifs: [string, string]; entries: Entry[] } | null>(null);
  const close = useCallback(() => setOpen(null), []);

  useEffect(() => {
    let cancelled = false;
    resultsApi.raw(taskId).then(
      (text) => !cancelled && setRows(parsePmetFile(text)),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  // The same selection as the visualize page starts with.
  const processed = useMemo(() => rows && processPmetResult(rows, P_LIMIT, 30, true), [rows]);
  const heatmap = useMemo(() => processed && buildHeatmap(processed.filtered, processed.motifs, 'Overlap'), [processed]);
  const colours = useMemo(() => (heatmap ? fills(heatmap, 0, theme) : []), [heatmap, theme]);
  const pairs = useMemo(
    () => Object.values(processed?.filtered ?? {}).flat().sort((a, b) => a.p_adj_bonf - b.p_adj_bonf),
    [processed],
  );

  if (failed) return <p className="py-16 text-center text-slate-600">{t('task.result.failed')}</p>;
  if (!processed) return <p className="py-16 text-center text-slate-600">{t('task.result.loading')}</p>;
  if (!heatmap) return <p className="py-16 text-center text-slate-600">{t('task.result.none')}</p>;

  const colourOf = (cluster: string) => clusterColours(heatmap.clusters, cluster, theme)[1];
  // The heatmap holds the leading motifs only, so a pair of the table may not be on it.
  const cellOf = (a: string, b: string): Cell | null => {
    const at = [heatmap.motifs.indexOf(a), heatmap.motifs.indexOf(b)];
    return Math.min(...at) < 0 ? null : { row: Math.max(...at), col: Math.min(...at) };
  };

  return (
    <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-12">
      <section className="relative lg:col-span-7">
        <h2 className="mb-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs font-normal text-slate-600">
          {heatmap.clusters.map((cluster) => (
            <span key={cluster}>
              <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colourOf(cluster) }} />
              {cluster}
            </span>
          ))}
        </h2>
        <PairHeatmap
          motifs={heatmap.motifs}
          fills={colours}
          active={hovered ?? (open && cellOf(...open.motifs))}
          onHover={setHovered}
          onSelect={(cell) => {
            const entries = heatmap.panels[0].cells[cellIndex(cell.row, cell.col)];
            setOpen(entries ? { motifs: [heatmap.motifs[cell.col], heatmap.motifs[cell.row]], entries } : null);
          }}
        />
        <PairPanel
          pair={
            open && {
              title: open.motifs.join(' × '),
              entries: open.entries.map((e) => ({ label: e.cluster, colour: colourOf(e.cluster) ?? overlapColour(theme), p: e.pAdj, genes: e.genes })),
            }
          }
          pLabel={t('viz.modal.metric.padj')}
          onClose={close}
        />
      </section>

      <section className="lg:col-span-5">
        <h2 className="mb-2 text-lg font-bold">
          {t('task.result.top')}
          <span className="ml-2 text-sm font-normal text-slate-600">{t('task.result.count').replace('{n}', pairs.length.toLocaleString())}</span>
        </h2>
        <table className="data-table">
          <thead>
            <tr>
              <th className="!px-0">{t('task.result.pair')}</th>
              <th className="text-right">{t('viz.data.col.genes')}</th>
              <th className="!pr-0 text-right">{t('viz.modal.metric.padj')}</th>
            </tr>
          </thead>
          <tbody>
            {pairs.slice(0, TOP).map((r) => {
              const cell = cellOf(r.motif1, r.motif2);
              return (
                <tr
                  key={`${r.cluster}${r.motif_pair}`}
                  onPointerEnter={() => setHovered(cell)}
                  onPointerLeave={() => setHovered(null)}
                  onClick={() => setOpen({ motifs: [r.motif1, r.motif2], entries: [{ cluster: r.cluster, pAdj: r.p_adj_bonf, genes: r.genes }] })}
                  className="cursor-pointer hover:bg-slate-100"
                >
                  <td className="mono !px-0 !py-2 text-[13px] text-slate-900">
                    <i className="mr-2.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colourOf(r.cluster) }} title={r.cluster} />
                    {r.motif1} × {r.motif2}
                  </td>
                  <td className="mono !py-2 text-right text-[13px]">{r.gene_num}</td>
                  <td className="mono whitespace-nowrap !py-2 !pr-0 text-right text-[13px]">{r.p_adj_bonf.toExponential(1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
