'use client';

import { MotifResult } from '@/lib/pmetFile';
import { processPmetResult } from '@/lib/pmetSelection';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import PairHeatmap, { Cell, cellIndex } from '@/components/PairHeatmap';
import PairPanel from '@/components/PairPanel';
import PairSide from '@/components/PairSide';
import ClusterCards from '@/components/ClusterCards';
import { DotPlot, GeneRanking, MotifNetwork, geneRanking } from '@/components/ResultViews';
import { useTranslation } from '@/lib/i18n';
import { buildHeatmap, clusterColours, Entry, fills, logP, overlapColour, savePng } from '@/lib/pairHeatmap';
import { useDark } from '@/lib/theme';

export type WorkbenchTab = 'heatmap' | 'dots' | 'network' | 'genes' | 'data' | 'motifs';

interface OpenPair {
  motif1: string;
  motif2: string;
  /** Several when the pair is significant in several clusters. */
  entries: Entry[];
}

const PAGE_SIZE = 20;

function discardSharedMotifs(motifsMap: Record<string, string[]>): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const clusterNames = Object.keys(motifsMap);
  for (const clu of clusterNames) {
    const others = new Set(clusterNames.filter((c) => c !== clu).flatMap((c) => motifsMap[c]));
    result[clu] = motifsMap[clu].filter((m) => !others.has(m));
  }
  return result;
}

// The filters of the result last shown, kept while another tab or page is open.
const kept = {
  of: '',
  uniquePairs: true,
  merged: false,
  hidden: [] as string[],
  maxMotifs: 30,
  pAdj: 0.05,
  tablePage: 0,
  pageSize: PAGE_SIZE,
  searchQuery: '',
  sortCol: 'p_adj_bh' as string,
  sortAsc: true,
};
const DEFAULTS = { ...kept };

/** Heatmaps, table and motif lists of one PMET result, with its filters. The tabs are the caller's. */
export default function ResultWorkbench({ rows: allResults, name: fileName, tab }: { rows: MotifResult[]; name: string; tab: WorkbenchTab }) {
  const { t } = useTranslation();
  const theme = useDark() ? 'dark' : 'light';
  const start = kept.of === fileName ? kept : DEFAULTS;
  const [uniquePairs, setUniquePairs] = useState(start.uniquePairs);
  // Each cluster in its own panel, or all in one; and the clusters turned off.
  const [merged, setMerged] = useState(start.merged);
  const [hidden, setHidden] = useState(start.hidden);
  const [filterOpen, setFilterOpen] = useState(false);
  // A cap on the motifs of the heatmap, 30 as in the plots of the command line.
  const [maxMotifs, setMaxMotifs] = useState(start.maxMotifs);
  const [pAdj, setPAdj] = useState(start.pAdj);
  const [tablePage, setTablePage] = useState(start.tablePage);
  const [pageSize, setPageSize] = useState(start.pageSize);
  const [searchQuery, setSearchQuery] = useState(start.searchQuery);
  const [sortCol, setSortCol] = useState(start.sortCol);
  const [sortAsc, setSortAsc] = useState(start.sortAsc);
  const [clickedCell, setClickedCell] = useState<OpenPair | null>(null);
  const [hovered, setHovered] = useState<(Cell & { panel: number; x: number; y: number }) | null>(null);
  const closePair = useCallback(() => setClickedCell(null), []);
  const [helpOpen, setHelpOpen] = useState(false);
  // Beside a single heatmap: the pair under the pointer in the list, and the one opened there.
  const [sideHover, setSideHover] = useState<MotifResult | null>(null);
  const [sideOpen, setSideOpen] = useState<MotifResult | null>(null);
  // How many panels stand side by side, to give row names to the first of each row only.
  const grid = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const count = () => setColumns(Math.max(1, getComputedStyle(element).gridTemplateColumns.split(' ').length));
    count();
    const observer = new ResizeObserver(count);
    observer.observe(element);
    return () => observer.disconnect();
  }, [tab]);

  useEffect(() => {
    Object.assign(kept, { of: fileName, uniquePairs, merged, hidden, maxMotifs, pAdj, tablePage, pageSize, searchQuery, sortCol, sortAsc });
  });
  useEffect(() => {
    setClickedCell(null);
    setSideOpen(null);
  }, [tab]);

  // Process data
  const processed = useMemo(() => {
    if (allResults.length === 0) return null;
    return processPmetResult(allResults, pAdj, maxMotifs, uniquePairs);
  }, [allResults, pAdj, maxMotifs, uniquePairs]);

  const clusters = useMemo(() => (processed ? Object.keys(processed.filtered).sort() : []), [processed]);

  // Stable cluster → color map shared by heatmap, motifs tab, and data viewer.
  const clusterColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    clusters.forEach((c) => {
      map[c] = clusterColours(clusters, c, theme)[1];
    });
    return map;
  }, [clusters, theme]);

  const visible = useMemo(() => clusters.filter((c) => !hidden.includes(c)), [clusters, hidden]);
  const allVisible = visible.length === clusters.length;
  // What the dot plot, network and gene ranking draw: the significant pairs of the clusters on show.
  const viewRows = useMemo(() => (processed ? visible.flatMap((c) => processed.filtered[c] ?? []) : []), [processed, visible]);

  // The dot plot compares clusters, so it keeps the pairs that several clusters share.
  const dotRows = useMemo(
    () => allResults.filter((r) => r.p_adj_bonf <= pAdj && visible.includes(r.cluster) && r.motif1 !== r.motif2),
    [allResults, pAdj, visible],
  );

  // The pairs each card counts and sketches: those the heatmaps draw, among their motifs.
  const cardRows = useMemo(() => {
    if (!processed) return {};
    const drawn = new Set(Object.values(processed.motifs).flat());
    return Object.fromEntries(
      Object.entries(processed.filtered).map(([c, rows]) => [c, rows.filter((r) => drawn.has(r.motif1) && drawn.has(r.motif2) && r.motif1 !== r.motif2)]),
    );
  }, [processed]);
  // Validate p_adj
  const pAdjWarning = useMemo(() => {
    if (allResults.length === 0 || !processed) return null;
    const allFiltered = Object.values(processed.filtered).flat();
    if (allFiltered.length === 0) {
      return t('viz.err.no_filter_data');
    }
    return null;
  }, [allResults, processed, t]);

  const heatmap = useMemo(
    () => processed && buildHeatmap(processed.filtered, processed.motifs, { shown: visible, together: merged }),
    [processed, visible, merged],
  );
  const panelFills = useMemo(() => heatmap?.panels.map((_, i) => fills(heatmap, i, theme)) ?? [], [heatmap, theme]);

  // Motifs tab: per-cluster list + which motifs are exclusive to each cluster.
  const motifsByCluster = useMemo(() => {
    if (!processed) return null;
    const names = Object.keys(processed.motifs).sort();
    const exclusive = discardSharedMotifs(processed.motifs);
    return names.map((clu) => {
      const all = [...processed.motifs[clu]].sort();
      const exclSet = new Set(exclusive[clu]);
      return {
        cluster: clu,
        color: clusterColorMap[clu] || '#64748b',
        all,
        exclusiveCount: exclSet.size,
        isExclusive: (m: string) => exclSet.has(m),
      };
    });
  }, [processed, clusterColorMap]);

  const copyClusterMotifs = useCallback((motifs: string[]) => {
    navigator.clipboard?.writeText(motifs.join('\n'));
  }, []);

  const downloadMotifsTsv = useCallback(() => {
    if (!motifsByCluster) return;
    const rows: string[] = ['cluster\tmotif\texclusive'];
    for (const c of motifsByCluster) {
      for (const m of c.all) {
        rows.push(`${c.cluster}\t${m}\t${c.isExclusive(m) ? 'yes' : 'no'}`);
      }
    }
    const blob = new Blob([rows.join('\n')], { type: 'text/tab-separated-values' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const base = fileName.replace(/\.(txt|tsv)$/i, '') || 'pmet';
    a.download = `${base}_top_motifs.tsv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [motifsByCluster, fileName]);

  // Data viewer
  const tableData = useMemo(() => {
    if (!processed) return [];
    let data = visible.flatMap((c) => processed.filtered[c] ?? []);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      data = data.filter(
        (r) => r.cluster.toLowerCase().includes(q) || r.motif1.toLowerCase().includes(q) || r.motif2.toLowerCase().includes(q) || r.genes.some((g) => g.toLowerCase().includes(q))
      );
    }
    const dir = sortAsc ? 1 : -1;
    data = [...data].sort((a, b) => {
      const av = a[sortCol as keyof MotifResult];
      const bv = b[sortCol as keyof MotifResult];
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
    return data;
  }, [processed, visible, searchQuery, sortCol, sortAsc]);

  const tablePages = Math.ceil(tableData.length / pageSize);
  const pageData = tableData.slice(tablePage * pageSize, (tablePage + 1) * pageSize);

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortAsc(!sortAsc);
    } else {
      setSortCol(col);
      setSortAsc(true);
    }
    setTablePage(0);
  };
  const sortIcon = (col: string) => (sortCol === col ? (sortAsc ? ' ▲' : ' ▼') : '');

  const downloadHeatmap = () => {
    if (heatmap) savePng(heatmap, fileName, `${fileName.replace(/\.(txt|tsv)$/i, '') || 'pmet'}_heatmap.png`);
  };

  const downloadTsv = useCallback(() => {
    if (tableData.length === 0) return;
    const header = ['Cluster', 'Motif1', 'Motif2', 'Genes', 'Total_Genes', 'Cluster_Genes', 'P_value', 'P_adj_BH', 'P_adj_Bonf', 'P_adj_Global', 'Gene_List'];
    const rows = tableData.map((r) =>
      [r.cluster, r.motif1, r.motif2, r.gene_num, r.total_genes, r.cluster_genes, r.p_value, r.p_adj_bh, r.p_adj_bonf, r.p_adj_global, r.genes.join(';')].join('\t')
    );
    const blob = new Blob([header.join('\t') + '\n' + rows.join('\n')], { type: 'text/tab-separated-values' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pmet_filtered_${allVisible ? 'all' : visible.join('_')}.tsv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [tableData, allVisible, visible]);

  // Any change of the filters closes the pair that was open.
  const refilter = (change: () => void) => {
    change();
    setTablePage(0);
    setClickedCell(null);
    setSideOpen(null);
  };
  const isOpen = (r: MotifResult) =>
    clickedCell?.entries[0].cluster === r.cluster && [r.motif1, r.motif2].every((m) => m === clickedCell.motif1 || m === clickedCell.motif2);
  const openRow = (r: MotifResult) =>
    setClickedCell({ motif1: r.motif1, motif2: r.motif2, entries: [{ cluster: r.cluster, pAdj: r.p_adj_bonf, genes: r.genes }] });

  // The cell under the pointer is marked in every panel, so clusters can be compared.
  const openAt = clickedCell && heatmap && [clickedCell.motif1, clickedCell.motif2].map((m) => heatmap.motifs.indexOf(m));
  // One heatmap leaves room beside it for its pairs, so no floating panel is needed.
  const single = tab === 'heatmap' && heatmap?.panels.length === 1;
  const sideRows = useMemo(() => {
    if (!single || !heatmap || !processed) return [];
    const shown = new Set(heatmap.motifs);
    const title = heatmap.panels[0].title;
    return (title ? processed.filtered[title] ?? [] : Object.values(processed.filtered).flat())
      .filter((r) => shown.has(r.motif1) && shown.has(r.motif2))
      .sort((a, b) => a.p_adj_bonf - b.p_adj_bonf);
  }, [single, heatmap, processed]);
  const cellOfRow = (r: MotifResult | null): Cell | null => {
    if (!r || !heatmap) return null;
    const at = [heatmap.motifs.indexOf(r.motif1), heatmap.motifs.indexOf(r.motif2)];
    return Math.min(...at) < 0 ? null : { row: Math.max(...at), col: Math.min(...at) };
  };
  const marked: Cell | null =
    hovered ?? cellOfRow(sideHover) ?? cellOfRow(sideOpen) ?? (openAt && { row: Math.max(...openAt), col: Math.min(...openAt) });
  const hoveredEntries = hovered ? heatmap?.panels.flatMap((panel) => panel.cells[cellIndex(hovered.row, hovered.col)] ?? []) : [];

  const saveTsv = (suffix: string, lines: (string | number)[][]) => {
    const url = URL.createObjectURL(new Blob([lines.map((l) => l.join('\t')).join('\n') + '\n'], { type: 'text/tab-separated-values' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName.replace(/\.(txt|tsv)$/i, '') || 'pmet'}_${suffix}.tsv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const downloads = {
    heatmap: { run: downloadHeatmap, label: t('viz.heat.download.button') },
    dots: { run: downloadTsv, label: t('viz.data.download') },
    network: {
      run: () => saveTsv('network', [['cluster', 'motif1', 'motif2', 'p_adj_bonf'], ...viewRows.map((r) => [r.cluster, r.motif1, r.motif2, r.p_adj_bonf])]),
      label: t('viz.net.download'),
    },
    genes: {
      run: () =>
        saveTsv('top_genes', [
          ['cluster', 'gene', 'significant_pairs', 'pairs'],
          ...visible.flatMap((c) => geneRanking(viewRows, c).slice(0, 100).map(([g, rs]) => [c, g, rs.length, rs.map((r) => `${r.motif1}x${r.motif2}`).join(';')])),
        ]),
      label: t('viz.gene.download'),
    },
    data: { run: downloadTsv, label: t('viz.data.download') },
    motifs: { run: downloadMotifsTsv, label: t('viz.motifs.download') },
  };

  // Small and inline: these are adjustments, not a form.
  const numberField = 'input-field mono w-20 px-2 py-1 text-right';

  return (
    <div>
      {tab === 'heatmap' && clusters.length > 0 && (
        <div className="mb-4">
          <ClusterCards
            clusters={clusters}
            rows={cardRows}
            view={merged ? { kind: 'merged' } : visible.length === 1 && clusters.length > 1 ? { kind: 'one', cluster: visible[0] } : { kind: 'split' }}
            onChange={(next) =>
              refilter(() => {
                setMerged(next.kind === 'merged');
                setHidden(next.kind === 'one' ? clusters.filter((c) => c !== next.cluster) : []);
              })
            }
            colourOf={(c) => clusterColorMap[c]}
            overlap={overlapColour(theme)}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-slate-600">
        {/* The heatmap has its cards; the dot plot shows every cluster as a column. */}
        {tab !== 'heatmap' && tab !== 'dots' && (
          // Any number of clusters can be on; at least one stays on.
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('viz.filter.cluster')}>
            {clusters.map((c) => {
              const on = !hidden.includes(c);
              const colour = clusterColorMap[c];
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  disabled={on && visible.length === 1}
                  title={on && visible.length === 1 ? t('viz.cluster.last') : undefined}
                  onClick={() => refilter(() => setHidden(on ? [...hidden, c] : hidden.filter((x) => x !== c)))}
                  className={`inline-flex items-center gap-2 rounded-full border py-1 pl-2 pr-3 text-sm transition-colors disabled:cursor-default ${
                    on ? 'font-medium text-slate-900' : 'border-hairline text-slate-500 hover:border-slate-400 hover:text-slate-700'
                  }`}
                  style={on ? { borderColor: colour, background: `${colour}1a` } : undefined}
                >
                  <span
                    className="flex h-4 w-4 items-center justify-center rounded text-[10px] font-bold text-white"
                    style={on ? { background: colour } : { boxShadow: `inset 0 0 0 1.5px ${colour}` }}
                    aria-hidden="true"
                  >
                    {on && '✓'}
                  </span>
                  {c}
                </button>
              );
            })}
            {!allVisible && (
              <button type="button" onClick={() => refilter(() => setHidden([]))} className="text-sm font-medium text-primary-700 hover:underline">
                {t('viz.cluster.all_on')}
              </button>
            )}
          </div>
        )}
        <div className="relative ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {tab === 'data' && (
            <input
              type="search"
              placeholder={t('viz.data.search')}
              aria-label={t('viz.data.search')}
              className="input-field py-1.5 sm:w-56"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setTablePage(0);
              }}
            />
          )}
          <button
            type="button"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-hairline bg-surface px-3 py-1.5 text-slate-900 hover:border-slate-400"
          >
            {t('viz.filter.button')}
            <span className="mono text-xs text-slate-600">
              p.adj ≤ {pAdj} · {t('viz.filter.summary').replace('{n}', String(maxMotifs))}
            </span>
            <span aria-hidden="true" className={`text-xs transition-transform ${filterOpen ? 'rotate-180' : ''}`}>▾</span>
          </button>
          <button type="button" onClick={downloads[tab].run} disabled={tableData.length === 0} className="font-medium text-primary-700 hover:underline disabled:opacity-40">
            {downloads[tab].label}
          </button>
          {filterOpen && (
            <FilterPopover onClose={() => setFilterOpen(false)}>
              <label className="flex items-center justify-between gap-6 border-b border-hairline py-2.5">
                <span>
                  {t('viz.filter.padj.label')}
                  <small className="block text-xs text-slate-500">{t('viz.filter.padj.note')}</small>
                </span>
                {/* Not controlled: a value is applied once it is valid, so half-typed ones are kept. */}
                <input
                  // Text, not number: a number field shows the browser's decimal comma.
                  type="text"
                  inputMode="decimal"
                  className={numberField}
                  defaultValue={pAdj}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value.replace(',', '.'));
                    if (v > 0 && v <= 1) refilter(() => setPAdj(v));
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-6 border-b border-hairline py-2.5">
                <span>
                  {t('viz.filter.max.label')}
                  <small className="block text-xs text-slate-500">{t('viz.filter.max.note')}</small>
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  className={numberField}
                  defaultValue={maxMotifs}
                  onChange={(e) => {
                    const v = parseInt(e.target.value);
                    if (v >= 3) refilter(() => setMaxMotifs(v));
                  }}
                />
              </label>
              <label className="flex items-center justify-between gap-6 py-2.5">
                <span>
                  {t('viz.filter.unique')}
                  <small className="block text-xs text-slate-500">{t('viz.filter.unique.note')}</small>
                </span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[rgb(var(--primary-700))]"
                  checked={uniquePairs}
                  onChange={(e) => refilter(() => setUniquePairs(e.target.checked))}
                />
              </label>
              <button type="button" onClick={() => setHelpOpen((v) => !v)} className="mt-1 text-xs font-medium text-primary-700 hover:underline">
                {t('viz.help.title')}
              </button>
              {helpOpen && (
                <dl className="mt-3 space-y-3 text-xs leading-relaxed text-slate-600">
                  {(
                    [
                      ['viz.filter.padj', 'viz.help.padj'],
                      ['viz.filter.maxMotifs', 'viz.help.maxMotifs'],
                      ['viz.filter.unique', 'viz.help.unique'],
                      ['viz.help.algo.label', 'viz.help.algo.body'],
                    ] as const
                  ).map(([term, text]) => (
                    <div key={term}>
                      <dt className="font-medium text-slate-900">{t(term)}</dt>
                      <dd>{t(text)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </FilterPopover>
          )}
        </div>
      </div>

      <div className="relative mt-5">
        {/* Over the empty upper half of the triangle, and in view while the page scrolls. */}
        <div className="pointer-events-none sticky top-20 z-30 h-0">
          <PairPanel
            pair={
              single ? null : clickedCell && {
                title: `${clickedCell.motif1} × ${clickedCell.motif2}`,
                entries: clickedCell.entries.map((e) => ({ label: e.cluster, colour: clusterColorMap[e.cluster], p: e.pAdj, genes: e.genes })),
              }
            }
            pLabel={t('viz.modal.metric.padj')}
            onClose={closePair}
          />
        </div>

        {pAdjWarning ? (
          <p className="py-16 text-center text-slate-600">{pAdjWarning}</p>
        ) : tab === 'heatmap' ? (
          <div>
            {!heatmap && <p className="py-16 text-center text-slate-600">{t('viz.empty.filtered')}</p>}
            {heatmap && (
              <p className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                {t('viz.heat.scale')}
                <span className="mono">-log10(p.adj) {heatmap.min.toFixed(1)}</span>
                <i className="h-1.5 w-28 rounded-full bg-gradient-to-r from-slate-200 to-slate-500" />
                <span className="mono">{heatmap.max.toFixed(1)}</span>
              </p>
            )}
            <div
              ref={grid}
              className={single ? 'grid items-start gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,auto)_minmax(22rem,1fr)]' : 'grid gap-x-8 gap-y-10'}
              // As many side by side as fit while the cells keep their smallest size.
              style={single ? undefined : { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${Math.max(260, (heatmap?.motifs.length ?? 0) * 19 + 60)}px), 1fr))` }}
            >
              {heatmap?.panels.map(({ title, cells }, panel) => (
                <section key={title ?? 'together'}>
                  <h2 className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    {(title ? [title] : [...visible, t('viz.cluster.overlap')]).map((cluster) => (
                      <span key={cluster} className="flex items-center gap-2 font-semibold text-slate-900">
                        <i className="h-2.5 w-2.5 rounded-sm" style={{ background: clusterColorMap[cluster] ?? overlapColour(theme) }} />
                        {cluster}
                      </span>
                    ))}
                    <span className="text-xs font-normal text-slate-500">
                      {t('viz.heat.pairs').replace('{n}', String(cells.filter(Boolean).length))}
                    </span>
                  </h2>
                  <div className="overflow-x-auto">
                    <PairHeatmap
                      // Small enough to fit on the screen, but its labels stay readable (about 10 px).
                      minScale={0.8}
                      fitScreen
                      // Row names once per row of panels: the ones to the right share them.
                      rowLabels={panel % columns === 0}
                      align="left"
                      motifs={heatmap.motifs}
                      fills={panelFills[panel]}
                      active={marked}
                      ripple={!hovered || hovered.panel === panel}
                      onHover={(cell, e) => setHovered(cell && { ...cell, panel, x: e.clientX, y: e.clientY })}
                      // A few motifs stay at about their own size instead of filling the width.
                      maxScale={single ? 1.25 : 1.6}
                      onSelect={({ row, col }) => {
                        setHovered(null); // the panel now says it all
                        if (single) {
                          const pair = [heatmap.motifs[row], heatmap.motifs[col]];
                          setSideOpen(sideRows.find((r) => pair.includes(r.motif1) && pair.includes(r.motif2)) ?? null);
                          return;
                        }
                        const entries = cells[cellIndex(row, col)];
                        setClickedCell(entries ? { motif1: heatmap.motifs[col], motif2: heatmap.motifs[row], entries } : null);
                      }}
                    />
                  </div>
                </section>
              ))}
              {single && (
                <PairSide rows={sideRows} open={sideOpen} colourOf={(c) => clusterColorMap[c]} onOpen={setSideOpen} onHover={setSideHover} />
              )}
            </div>
            {hovered && heatmap && (
              <div
                className="pointer-events-none fixed z-40 w-max max-w-[260px] rounded border border-slate-400 bg-surface px-3 py-2 text-xs shadow-lg"
                style={{ left: Math.min(hovered.x + 16, window.innerWidth - 270), top: hovered.y + 16 }}
              >
                <p className="mono font-semibold text-slate-900">
                  {heatmap.motifs[hovered.col]} × {heatmap.motifs[hovered.row]}
                </p>
                {hoveredEntries?.map((entry) => (
                  <p key={entry.cluster} className="mt-1">
                    <i className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ background: clusterColorMap[entry.cluster] }} />
                    {entry.cluster} <span className="mono">{logP(entry.pAdj).toFixed(1)}</span> · {entry.genes.length} {t('viz.genes')}
                  </p>
                ))}
                {hoveredEntries?.length === 0 && <p className="mt-1 text-slate-600">{t('viz.not_significant')}</p>}
              </div>
            )}
          </div>
        ) : tab === 'dots' ? (
          <DotPlot rows={dotRows} clusters={visible} colourOf={(c) => clusterColorMap[c]} />
        ) : tab === 'network' ? (
          <MotifNetwork rows={viewRows} clusters={visible} colourOf={(c) => clusterColorMap[c]} />
        ) : tab === 'genes' ? (
          <GeneRanking rows={viewRows} clusters={visible} colourOf={(c) => clusterColorMap[c]} />
        ) : tab === 'data' ? (
          <div>
            <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
              <table className="data-table text-xs">
                <thead>
                  <tr>
                    {(
                      [
                        ['cluster', t('viz.data.col.cluster'), 'text-left', t('viz.data.tooltip.cluster')],
                        ['motif1', t('viz.data.col.motif1'), 'text-left', ''],
                        ['motif2', t('viz.data.col.motif2'), 'text-left', ''],
                        ['gene_num', t('viz.data.col.genes'), 'text-right', t('viz.data.tooltip.genes')],
                        ['p_value', t('viz.data.col.pvalue'), 'text-right', t('viz.data.tooltip.pvalue')],
                        ['p_adj_bh', t('viz.data.col.padj_bh'), 'text-right', t('viz.data.tooltip.padj_bh')],
                        ['p_adj_bonf', t('viz.data.col.padj_bonf'), 'text-right', t('viz.data.tooltip.padj_bonf')],
                      ] as [string, string, string, string][]
                    ).map(([col, label, align, tip]) => (
                      <th
                        key={col}
                        title={tip || undefined}
                        className={`${align} !px-3 !py-2.5 cursor-pointer select-none hover:text-primary-700 transition-colors whitespace-nowrap`}
                        onClick={() => handleSort(col)}
                      >
                        {label}
                        {sortIcon(col)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pageData.map((r, i) => {
                    const clusterColor = clusterColorMap[r.cluster] || '#64748b';
                    return (
                      <tr
                        key={`${tablePage}-${i}`}
                        onClick={() => openRow(r)}
                        className={`cursor-pointer ${isOpen(r) ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                      >
                        <td className="!px-3 !py-2.5">
                          <span className="inline-block rounded px-2 py-0.5 text-xs font-medium" style={{ color: clusterColor, backgroundColor: `${clusterColor}14` }}>
                            {r.cluster}
                          </span>
                        </td>
                        <td className="!px-3 !py-2.5 font-mono text-xs whitespace-nowrap">{r.motif1}</td>
                        <td className="!px-3 !py-2.5 font-mono text-xs whitespace-nowrap">{r.motif2}</td>
                        <td className="!px-3 !py-2.5 text-right font-mono text-xs whitespace-nowrap">
                          <span className="font-semibold text-slate-800">{r.gene_num}</span>
                          <span className="text-slate-500">/{r.total_genes}</span>
                        </td>
                        <td className="!px-3 !py-2.5 text-right font-mono text-xs whitespace-nowrap">{r.p_value.toExponential(2)}</td>
                        <td className="!px-3 !py-2.5 text-right font-mono text-xs whitespace-nowrap">{r.p_adj_bh.toExponential(2)}</td>
                        <td className="!px-3 !py-2.5 text-right font-mono text-xs whitespace-nowrap">{r.p_adj_bonf.toExponential(2)}</td>
                      </tr>
                    );
                  })}
                  {pageData.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        {t('viz.data.empty')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between mt-4 pt-4 border-t">
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <span>{t('viz.page.show')}</span>
                <select
                  className="border rounded px-2 py-1 text-sm"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setTablePage(0);
                  }}
                >
                  {[5, 10, 20, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <span>{t('viz.page.per_page')}</span>
              </div>
              <div className="flex items-center gap-3">
                <button className="px-3 py-1 text-sm border rounded hover:bg-slate-50 disabled:opacity-40" disabled={tablePage === 0} onClick={() => setTablePage(tablePage - 1)}>
                  {t('viz.page.prev')}
                </button>
                <span className="text-sm text-slate-500">
                  {t('viz.page.page_of_prefix')} {tablePage + 1} {t('viz.page.page_of_mid')} {Math.max(tablePages, 1).toLocaleString()}
                </span>
                <button
                  className="px-3 py-1 text-sm border rounded hover:bg-slate-50 disabled:opacity-40"
                  disabled={tablePage >= tablePages - 1}
                  onClick={() => setTablePage(tablePage + 1)}
                >
                  {t('viz.page.next')}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div>
            <p className="mb-4 text-sm text-slate-600">{t('viz.motifs.subhead')}</p>
            {motifsByCluster && motifsByCluster.length > 0 ? (
              <div className="space-y-4">
                {motifsByCluster.map((c) => (
                  <div key={c.cluster} className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-2.5 border-b" style={{ backgroundColor: `${c.color}12`, borderLeft: `4px solid ${c.color}` }}>
                      <div className="flex items-baseline gap-3 flex-wrap">
                        <span className="font-semibold text-sm" style={{ color: c.color }}>
                          {c.cluster}
                        </span>
                        <span className="text-xs text-slate-500">
                          {c.all.length} motif{c.all.length === 1 ? '' : 's'}
                          {c.exclusiveCount > 0 && (
                            <span>
                              {' '}
                              · <span className="font-medium text-slate-700">{c.exclusiveCount}</span> {t('viz.motifs.exclusive_suffix')}
                            </span>
                          )}
                        </span>
                      </div>
                      <button onClick={() => copyClusterMotifs(c.all)} className="text-xs text-primary-700 hover:text-primary-800 underline whitespace-nowrap">
                        {t('viz.motifs.copy')}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 p-3 bg-surface">
                      {c.all.map((m) => {
                        const excl = c.isExclusive(m);
                        return (
                          <span
                            key={m}
                            title={excl ? t('viz.motifs.tip.exclusive') : t('viz.motifs.tip.shared')}
                            className="text-xs font-mono rounded px-2 py-0.5 border"
                            style={
                              excl
                                ? {
                                    color: c.color,
                                    borderColor: `${c.color}55`,
                                    backgroundColor: `${c.color}0d`,
                                    fontWeight: 600,
                                  }
                                : {
                                    borderColor: 'var(--hairline)',
                                  }
                            }
                          >
                            {m}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500">{t('viz.motifs.empty')}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}


/** A small panel under the filter button; a click outside or Escape closes it. */
function FilterPopover({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !(target as Element).closest?.('[aria-expanded]')) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={box}
      className="fade-in absolute right-0 top-full z-40 mt-2 w-[22rem] rounded-xl border border-hairline bg-surface p-4 text-sm text-slate-700 shadow-[0_18px_48px_-12px_rgba(2,12,27,0.25)]"
    >
      {children}
    </div>
  );
}
