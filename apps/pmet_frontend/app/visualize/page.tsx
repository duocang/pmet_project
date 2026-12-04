'use client';

import { processPmetResult } from '@/lib/pmetSelection';
import { useState, useMemo, useCallback, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import PairHeatmap, { Cell, cellIndex } from '@/components/PairHeatmap';
import StartView from '@/components/StartView';
import { useTranslation } from '@/lib/i18n';
import { buildHeatmap, clusterColours, Entry, fills, logP, overlapColour, savePng } from '@/lib/pairHeatmap';
import { useDark } from '@/lib/theme';
import { apiUrl, resultsApi } from '@/lib/api';

interface OpenPair {
  motif1: string;
  motif2: string;
  /** Several when the pair is significant in several clusters. */
  entries: Entry[];
}

interface MotifResult {
  cluster: string;
  motif1: string;
  motif2: string;
  gene_num: number;
  total_genes: number;
  cluster_genes: number;
  p_value: number;
  p_adj_bh: number;
  p_adj_bonf: number;
  p_adj_global: number;
  genes: string[];
  motif_pair: string;
}

const PAGE_SIZE = 20;

// `|| fallback` is wrong for numeric parsing because 0 is a perfectly
// valid result value (a literal-zero p-value would be the *most*
// significant pair). PMET always emits scientific notation
// like 1.5e-43 today, so the bug is unreachable in practice — but a
// user-supplied custom TSV or a future precision tweak could trip it.
// Use a Number.isFinite gate so 0 stays 0 and only non-numeric junk
// falls back.
function numOr(value: string | undefined, fallback: number): number {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : fallback;
}

function intOr(value: string | undefined, fallback: number): number {
  const n = parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseRow(cols: string[]): MotifResult | null {
  if (cols.length < 8) return null;
  const p_bh = parseFloat(cols[7]);
  if (!Number.isFinite(p_bh)) return null;
  return {
    cluster: cols[0] ?? '',
    motif1: cols[1] ?? '',
    motif2: cols[2] ?? '',
    gene_num: intOr(cols[3], 0),
    total_genes: intOr(cols[4], 0),
    cluster_genes: intOr(cols[5], 0),
    p_value: numOr(cols[6], 1),
    p_adj_bh: p_bh,
    p_adj_bonf: numOr(cols[8], 1),
    p_adj_global: numOr(cols[9], 1),
    genes: cols[10] ? cols[10].split(';').filter(Boolean) : [],
    motif_pair: `${cols[1]}^^${cols[2]}`,
  };
}

function parsePmetFile(text: string): MotifResult[] {
  const lines = text.split('\n');
  const results: MotifResult[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const row = parseRow(line.split('\t'));
    if (row) results.push(row);
  }
  return results;
}

function discardSharedMotifs(motifsMap: Record<string, string[]>): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const clusterNames = Object.keys(motifsMap);
  for (const clu of clusterNames) {
    const others = new Set(clusterNames.filter((c) => c !== clu).flatMap((c) => motifsMap[c]));
    result[clu] = motifsMap[clu].filter((m) => !others.has(m));
  }
  return result;
}

// What the page shows, kept while the visitor is on another page of the site.
const kept = {
  allResults: [] as MotifResult[],
  fileName: '',
  uniquePairs: true,
  selectedCluster: 'All',
  maxMotifs: 30,
  pAdj: 0.05,
  tab: 'heatmap' as 'heatmap' | 'data' | 'motifs',
  tablePage: 0,
  pageSize: PAGE_SIZE,
  searchQuery: '',
  sortCol: 'p_adj_bh' as string,
  sortAsc: true,
};

function VisualizePageContent() {
  const { t } = useTranslation();
  const router = useRouter();
  const taskParam = useSearchParams()?.get('task') ?? null;
  const theme = useDark() ? 'dark' : 'light';
  const [allResults, setAllResults] = useState(kept.allResults);
  const [fileName, setFileName] = useState(kept.fileName);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [uniquePairs, setUniquePairs] = useState(kept.uniquePairs);
  const [selectedCluster, setSelectedCluster] = useState(kept.selectedCluster);
  // Total motif cap on the heatmap. Was previously called `topN` and
  // defaulted to 5, matching the old "top-N pair" semantics; with the
  // new scoring algorithm (see processPmetResult) it's a global motif
  // cap and 30 is the same default R uses everywhere else.
  const [maxMotifs, setMaxMotifs] = useState(kept.maxMotifs);
  const [pAdj, setPAdj] = useState(kept.pAdj);
  const [tab, setTab] = useState(kept.tab);
  const [tablePage, setTablePage] = useState(kept.tablePage);
  const [pageSize, setPageSize] = useState(kept.pageSize);
  const [searchQuery, setSearchQuery] = useState(kept.searchQuery);
  const [sortCol, setSortCol] = useState(kept.sortCol);
  const [sortAsc, setSortAsc] = useState(kept.sortAsc);
  const [clickedCell, setClickedCell] = useState<OpenPair | null>(null);
  const [hovered, setHovered] = useState<(Cell & { panel: number; x: number; y: number }) | null>(null);
  const [modalTabIdx, setModalTabIdx] = useState(0);
  // How far the pair panel was dragged. It stays there for the next pair.
  const [dragged, setDragged] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setClickedCell(null);
    const onResize = () => setDragged({ x: 0, y: 0 }); // or it could be left outside the window
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    Object.assign(kept, { allResults, fileName, uniquePairs, selectedCluster, maxMotifs, pAdj, tab, tablePage, pageSize, searchQuery, sortCol, sortAsc });
  });

  // The address names a task only while that task is shown.
  const leaveTask = useCallback(() => {
    if (taskParam) router.replace('/visualize');
  }, [taskParam, router]);

  const handleFile = useCallback((file: File) => {
    setError(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.tsv')) {
      setError(t('viz.err.bad_type'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const results = parsePmetFile(reader.result as string);
      if (results.length === 0) {
        setError(t('viz.err.no_rows'));
        return;
      }
      leaveTask();
      setAllResults(results);
      setFileName(file.name);
      setClickedCell(null);
      setSelectedCluster('All');
      setTablePage(0);
    };
    reader.readAsText(file);
  }, [t, leaveTask]);

  const loadExample = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(apiUrl.exampleResult());
      if (!res.ok) throw new Error(t('viz.err.example_load'));
      const text = await res.text();
      const results = parsePmetFile(text);
      if (results.length === 0) throw new Error(t('viz.err.example_empty'));
      leaveTask();
      setAllResults(results);
      setFileName('example_pmet_result.txt');
      setClickedCell(null);
      setSelectedCluster('All');
      setTablePage(0);
    } catch {
      setError(t('viz.err.example_failed'));
    }
  }, [t, leaveTask]);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const dropped = e.dataTransfer.files[0];
      if (dropped) handleFile(dropped);
    },
    [handleFile]
  );

  // Task source: when the page is opened as `/visualize?task=<id>` (from
  // the task detail page's "Open in Viewer" CTA), fetch the raw
  // motif_output.txt and feed it through the same parsePmetFile() the
  // upload-zone path uses. Earlier this went through resultsApi.get
  // (paginated JSON), but that endpoint caps at 5000 rows in pair_parallel's
  // file-order layout; large tasks (e.g. pmet_04359f067bbd, 18984 rows
  // with 360 Bonf-significant pairs spread throughout) saw truncated
  // input → wrong motif scoring → wrong heatmap vs the R-rendered PNG.
  // The raw endpoint streams the full file, no cap, and parsePmetFile
  // is the same function the upload zone already uses → both paths
  // are now byte-for-byte equivalent.
  // Hydration gate. The page is statically prerendered, so the SSR HTML
  // and the first client paint don't have access to useSearchParams()
  // — /visualize?task=<id> visitors briefly saw the prerendered upload
  // view before the loading branch could take over. We render the
  // loading shell unconditionally until mount finishes; only then do
  // we branch on taskParam vs upload. One frame of loading on
  // task-less first visits is a fair price for never flashing the
  // upload view to deeplinked viewers.
  // Coming back to a result that was kept, there is nothing to wait for.
  const [mounted, setMounted] = useState(fileName !== '' && !taskParam);
  useEffect(() => {
    setMounted(true);
  }, []);
  useEffect(() => {
    if (!taskParam || kept.fileName === `Task ${taskParam}`) return;
    let cancelled = false;
    setAllResults([]); // of another file
    setFileName('');
    setClickedCell(null);
    (async () => {
      try {
        const text = await resultsApi.raw(taskParam);
        if (cancelled) return;
        const results = parsePmetFile(text);
        if (results.length === 0) {
          setError(t('viz.err.no_rows'));
          return;
        }
        setAllResults(results);
        setFileName(`Task ${taskParam}`);
        setSelectedCluster('All');
        setTablePage(0);
      } catch {
        if (!cancelled) setError(t('viz.err.task_load'));
      }
    })();
    return () => { cancelled = true; };
  }, [taskParam, t]);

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

  const clusterOptions = useMemo(() => {
    if (!processed) return [];
    if (uniquePairs) {
      return ['All', 'Overlap', ...clusters];
    }
    return ['All', ...clusters];
  }, [processed, uniquePairs, clusters]);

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
    () => processed && buildHeatmap(processed.filtered, processed.motifs, selectedCluster),
    [processed, selectedCluster],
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
    let data: MotifResult[];
    if (selectedCluster === 'All' || selectedCluster === 'Overlap') {
      data = Object.values(processed.filtered).flat();
    } else {
      data = processed.filtered[selectedCluster] || [];
    }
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
  }, [processed, selectedCluster, searchQuery, sortCol, sortAsc]);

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
    a.download = `pmet_filtered_${selectedCluster}.tsv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [tableData, selectedCluster]);

  // Loading shell. Covers two cases:
  //   1. SSR + the first client paint (mounted = false). The upload
  //      view would otherwise be the prerendered HTML, flashing for
  //      anyone arriving via /visualize?task=<id>.
  //   2. Steady-state fetch of a task result.
  // After mount, taskParam from useSearchParams is reliable, so the
  // copy can show the specific task id. Pre-mount we render a generic
  // shell with no id (the SSR snapshot has no access to query params).
  const stillLoadingTask = !!taskParam && allResults.length === 0 && !error;
  if (!mounted || stillLoadingTask) {
    const [before, after] = t('viz.loading.subtitle').split('{id}');
    return (
      <StartView title={t('viz.title')} intro={t('viz.intro')}>
        <Loading>
          {mounted && taskParam && (
            <p className="mt-1 text-sm text-slate-600">
              {before}
              <span className="mono font-medium text-slate-800">{taskParam}</span>
              {after}
            </p>
          )}
        </Loading>
      </StartView>
    );
  }

  // Upload view
  if (allResults.length === 0) {
    return (
      <StartView title={t('viz.title')} intro={t('viz.intro')}>
        <div
          className={`rounded-xl border border-dashed px-6 py-14 transition-colors ${
            dragOver ? 'border-primary-700 bg-primary-50' : 'border-slate-400 bg-surface'
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <p className="text-lg font-medium text-slate-900">{t('viz.dnd.drop')}</p>
          <p className="mt-1.5 text-sm text-slate-600">{t('viz.dnd.accepts')}</p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <label className="btn-primary cursor-pointer focus-within:ring-2 focus-within:ring-primary-700 focus-within:ring-offset-2 focus-within:ring-offset-canvas">
              {t('viz.dnd.browse')}
              <input
                type="file"
                className="sr-only"
                accept=".txt,.tsv"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
            </label>
            <button type="button" onClick={loadExample} className="btn-secondary">
              {t('viz.example')}
            </button>
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      </StartView>
    );
  }

  // Any change of the filters closes the pair that was open.
  const refilter = (change: () => void) => {
    change();
    setTablePage(0);
    setClickedCell(null);
  };
  const open = clickedCell?.entries[modalTabIdx];
  const isOpen = (r: MotifResult) =>
    open?.cluster === r.cluster && [r.motif1, r.motif2].every((m) => m === clickedCell?.motif1 || m === clickedCell?.motif2);
  const openRow = (r: MotifResult) => {
    setModalTabIdx(0);
    setClickedCell({ motif1: r.motif1, motif2: r.motif2, entries: [{ cluster: r.cluster, pAdj: r.p_adj_bonf, genes: r.genes }] });
  };

  // The cell under the pointer is marked in every panel, so clusters can be compared.
  const openAt = clickedCell && heatmap && [clickedCell.motif1, clickedCell.motif2].map((m) => heatmap.motifs.indexOf(m));
  const marked: Cell | null = hovered ?? (openAt && { row: Math.max(...openAt), col: Math.min(...openAt) });
  const hoveredEntries = hovered ? heatmap?.panels.flatMap((panel) => panel.cells[cellIndex(hovered.row, hovered.col)] ?? []) : [];

  const motifCount = new Set(motifsByCluster?.flatMap((c) => c.all)).size;
  const tabs = [
    { id: 'heatmap', label: t('viz.tabs.heatmap'), download: downloadHeatmap, button: t('viz.heat.download.button') },
    { id: 'data', label: `${t('viz.tabs.data')} (${tableData.length.toLocaleString()})`, download: downloadTsv, button: t('viz.data.download') },
    { id: 'motifs', label: `Motif (${motifCount})`, download: downloadMotifsTsv, button: t('viz.motifs.download') },
  ] as const;
  const activeTab = tabs.find(({ id }) => id === tab)!;

  const startDrag = (down: React.PointerEvent<HTMLElement>) => {
    if ((down.target as Element).closest('button')) return;
    const handle = down.currentTarget;
    const box = handle.parentElement!.getBoundingClientRect();
    const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
    handle.setPointerCapture(down.pointerId);
    handle.onpointermove = (move) =>
      setDragged({
        x: dragged.x + within(move.clientX - down.clientX, 8 - box.left, window.innerWidth - 8 - box.right),
        // Below the navigation bar, with at least the title in view.
        y: dragged.y + within(move.clientY - down.clientY, 72 - box.top, window.innerHeight - 60 - box.top),
      });
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
    };
  };

  const numberField = 'input-field w-20 px-2.5 py-1.5';

  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <h1 className="mono break-all text-lg font-semibold">{fileName}</h1>
          <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-600">
            {allResults.length.toLocaleString()} {t('viz.side.rows')}
            <button
              type="button"
              className="underline underline-offset-4 hover:text-slate-900"
              onClick={() => {
                leaveTask();
                setAllResults([]);
                setFileName('');
                setClickedCell(null);
              }}
            >
              {t('viz.side.upload_another')}
            </button>
          </p>
        </div>
        <button type="button" onClick={activeTab.download} disabled={tableData.length === 0} className="btn-primary px-4 py-2">
          {activeTab.button}
        </button>
      </header>

      <div className="mt-5 flex flex-wrap items-center gap-x-7 gap-y-3 rounded-lg border border-hairline bg-surface px-4 py-3 text-sm">
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('viz.filter.cluster')}>
          {clusterOptions.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={selectedCluster === c}
              onClick={() => refilter(() => setSelectedCluster(c))}
              className={`rounded px-3 py-1.5 font-medium transition-colors ${
                selectedCluster === c ? 'bg-primary-700 text-on-primary' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {c === 'All' ? t('viz.cluster.all') : c === 'Overlap' ? t('viz.cluster.overlap') : c}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
          {t('viz.filter.padj')}
          {/* Not controlled: a value is applied once it is valid, so half-typed ones are kept. */}
          <input
            type="number"
            className={numberField}
            defaultValue={pAdj}
            min={0}
            max={1}
            step="any"
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (v > 0 && v <= 1) refilter(() => setPAdj(v));
            }}
          />
        </label>
        <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
          {t('viz.filter.maxMotifs')}
          <input
            type="number"
            className={numberField}
            defaultValue={maxMotifs}
            min={3}
            onChange={(e) => {
              const v = parseInt(e.target.value);
              if (v >= 3) refilter(() => setMaxMotifs(v));
            }}
          />
        </label>
        <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[rgb(var(--primary-700))]"
            checked={uniquePairs}
            onChange={(e) =>
              refilter(() => {
                setUniquePairs(e.target.checked);
                // Overlap is only offered for unique pairs.
                if (!e.target.checked && selectedCluster === 'Overlap') setSelectedCluster('All');
              })
            }
          />
          {t('viz.filter.unique')}
        </label>
        <details className="w-full text-xs text-slate-600 open:border-t open:border-hairline open:pt-3 xl:ml-auto xl:w-auto xl:open:w-full">
          <summary className="cursor-pointer select-none hover:text-slate-900">{t('viz.help.title')}</summary>
          <dl className="mt-3 grid gap-x-8 gap-y-3 leading-relaxed md:grid-cols-2">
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
        </details>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-6 border-b border-hairline text-sm">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => {
              setTab(id);
              setClickedCell(null);
            }}
            className={`-mb-px border-b-2 py-3 ${
              tab === id ? 'border-primary-700 font-medium text-primary-700' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
        {tab === 'data' && (
          <input
            type="search"
            placeholder={t('viz.data.search')}
            aria-label={t('viz.data.search')}
            className="input-field my-2 ml-auto py-1.5 sm:w-64"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setTablePage(0);
            }}
          />
        )}
      </div>

      <div className="relative mt-5">
        {/* Over the empty upper half of the triangle, and in view while the page scrolls. */}
        {clickedCell && open && (
          <div className="pointer-events-none sticky top-20 z-30 h-0">
            <section
              role="dialog"
              aria-label={`${clickedCell.motif1} × ${clickedCell.motif2}`}
              style={{ translate: `${dragged.x}px ${dragged.y}px` }}
              className="fade-in pointer-events-auto absolute right-0 top-0 w-[340px] rounded-lg border border-slate-400 bg-surface p-5 shadow-xl max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:w-auto"
            >
              <div
                onPointerDown={startDrag}
                className="-mx-5 -mt-5 flex cursor-grab touch-none select-none items-start justify-between gap-4 px-5 pt-5 active:cursor-grabbing"
              >
                <h2 className="mono break-all font-semibold">
                  {clickedCell.motif1} × {clickedCell.motif2}
                </h2>
                <button
                  type="button"
                  onClick={() => setClickedCell(null)}
                  aria-label={t('viz.modal.close')}
                  className="-mr-2 -mt-2 flex h-9 w-9 shrink-0 items-center justify-center text-xl leading-none text-slate-600 hover:text-slate-900"
                >
                  ×
                </button>
              </div>
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {clickedCell.entries.map((entry, i) => (
                  <button
                    key={entry.cluster}
                    type="button"
                    onClick={() => setModalTabIdx(i)}
                    aria-pressed={entry.cluster === open.cluster}
                    className={entry.cluster === open.cluster ? 'font-medium text-slate-900' : 'text-slate-600 hover:text-slate-900'}
                  >
                    <i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: clusterColorMap[entry.cluster] }} />
                    {entry.cluster}
                  </button>
                ))}
              </p>
              <p className="mt-4 flex justify-between gap-4 text-xs text-slate-600">
                <span>
                  {t('viz.modal.metric.padj')} <b className="mono ml-1 text-sm text-slate-900">{open.pAdj.toExponential(2)}</b>
                </span>
                <span>
                  {t('viz.modal.metric.genes')} <b className="mono ml-1 text-sm text-slate-900">{open.genes.length}</b>
                </span>
              </p>
              <div className="mt-3 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {open.genes.map((g) => (
                  <span key={g} className="mono rounded border border-hairline px-1.5 py-0.5 text-xs">{g}</span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(open.genes.join('\n'))}
                className="mt-4 text-xs text-primary-700 underline underline-offset-4"
              >
                {t('viz.modal.copy')}
              </button>
            </section>
          </div>
        )}

        {pAdjWarning ? (
          <p className="py-16 text-center text-slate-600">{pAdjWarning}</p>
        ) : tab === 'heatmap' ? (
          <div>
            {!heatmap && <p className="py-16 text-center text-slate-600">{t('viz.empty.filtered')}</p>}
            <div
              className="grid gap-x-10 gap-y-12"
              // As many side by side as fit with readable labels.
              style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${Math.max(340, (heatmap?.motifs.length ?? 0) * 17)}px), 1fr))` }}
            >
              {heatmap?.panels.map(({ title, cells }, panel) => (
                <section key={title ?? 'together'}>
                  <h2 className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                    {(title ? [title] : clusters).map((cluster) => (
                      <span key={cluster} className="flex items-center gap-2 font-semibold">
                        {cluster}
                        <i
                          className="h-2.5 w-20 rounded-sm"
                          style={{ background: `linear-gradient(to right, ${clusterColours(clusters, cluster, theme).join(',')})` }}
                        />
                      </span>
                    ))}
                    {!title && (
                      <span className="flex items-center gap-2 font-semibold">
                        {t('viz.cluster.overlap')}
                        <i className="h-2.5 w-2.5 rounded-sm" style={{ background: overlapColour(theme) }} />
                      </span>
                    )}
                    <span className="mono text-xs font-normal text-slate-600">
                      -log10(p.adj) {heatmap.min.toFixed(1)} – {heatmap.max.toFixed(1)}
                    </span>
                  </h2>
                  <PairHeatmap
                    motifs={heatmap.motifs}
                    fills={panelFills[panel]}
                    active={marked}
                    ripple={!hovered || hovered.panel === panel}
                    onHover={(cell, e) => setHovered(cell && { ...cell, panel, x: e.clientX, y: e.clientY })}
                    onSelect={({ row, col }) => {
                      const entries = cells[cellIndex(row, col)];
                      setModalTabIdx(0);
                      setClickedCell(entries ? { motif1: heatmap.motifs[col], motif2: heatmap.motifs[row], entries } : null);
                    }}
                  />
                </section>
              ))}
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

// Suspense wrapper required because VisualizePageContent calls
// useSearchParams() to read the optional ?task=<id> source. Without the
// boundary Next.js refuses to prerender the page statically.
//
// The fallback shape mirrors the in-component loading shell so the
// transition between SSR HTML and the post-hydration loading view is
// visually continuous — no copy or layout shift at the seam, which
// is what users perceive as "page flashing the wrong content".
function VisualizeFallback() {
  const { t } = useTranslation();
  return (
    <StartView title={t('viz.title')} intro={t('viz.intro')}>
      <Loading />
    </StartView>
  );
}

function Loading({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="card py-14">
      <svg className="mx-auto mb-4 h-7 w-7 animate-spin text-primary-700" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
        <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <p className="font-semibold text-slate-900">{t('viz.loading.title')}</p>
      {children}
    </div>
  );
}

export default function VisualizePage() {
  return (
    <Suspense fallback={<VisualizeFallback />}>
      <VisualizePageContent />
    </Suspense>
  );
}
