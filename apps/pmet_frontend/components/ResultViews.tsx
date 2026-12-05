'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import { PairDetail } from './PairSide';
import { useShowOnPhone } from '@/lib/useShowOnPhone';

const logP = (p: number) => -Math.log10(Math.max(p, 1e-300));
const pairName = (r: MotifResult) => [r.motif1, r.motif2].sort().join(' × ');

interface ViewProps {
  /** Significant pairs of the clusters on show. */
  rows: MotifResult[];
  clusters: string[];
  colourOf: (cluster: string) => string;
}

/** A box beside a view: what was clicked, or a hint. */
function Side({ children, focus }: { children: React.ReactNode; focus?: unknown }) {
  const box = useShowOnPhone<HTMLElement>(focus);
  return (
    <aside ref={box} className="min-w-0 scroll-mt-20 rounded-lg border border-hairline bg-surface p-4 text-sm lg:sticky lg:top-20">
      {children}
    </aside>
  );
}

function PairList({ rows, colourOf, label, onOpen }: { rows: MotifResult[]; colourOf: (c: string) => string; label: (r: MotifResult) => string; onOpen: (r: MotifResult) => void }) {
  return (
    <ul className="mt-3 divide-y divide-hairline">
      {rows.map((r) => (
        <li key={`${r.cluster}${r.motif_pair}`}>
          <button type="button" onClick={() => onOpen(r)} className="group flex w-full items-center justify-between gap-3 py-1.5 text-left">
            <span className="mono min-w-0 truncate text-slate-900 group-hover:text-primary-700">
              <i className="mr-2 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(r.cluster) }} />
              {label(r)}
            </span>
            <span className="mono shrink-0 text-xs text-slate-600">{r.p_adj_bonf.toExponential(1)} ›</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const STATS = 'mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline [&>div]:bg-surface [&>div]:px-3 [&>div]:py-2.5';

function Stat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div className="min-w-0">
      <dd className="mono truncate text-base font-semibold text-slate-900">{value}</dd>
      <dt className="text-[11px] leading-snug text-slate-600">{label}</dt>
    </div>
  );
}

/** One bar split by cluster, its length a share of the longest. */
function StackBar({ counts, clusters, colourOf, width }: { counts: Map<string, number>; clusters: string[]; colourOf: (c: string) => string; width: number }) {
  return (
    <span className="flex h-2.5 overflow-hidden rounded-sm" style={{ width: `${width}%` }}>
      {clusters.map((c) => (counts.get(c) ? <i key={c} style={{ flex: counts.get(c), background: colourOf(c) }} /> : null))}
    </span>
  );
}

const DOT_ROWS = 30;
const DOT_PER_CLUSTER = 8;

/**
 * Motif pairs by cluster, as in a single-cell dot plot. Each cluster brings its strongest pairs,
 * and the rows are grouped by the cluster where a pair is strongest, so the dots fall in steps.
 */
export function DotPlot({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<MotifResult | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const { all, pairs, shares, low, high } = useMemo(() => {
    const byPair = new Map<string, MotifResult[]>();
    for (const r of rows) (byPair.get(pairName(r)) ?? byPair.set(pairName(r), []).get(pairName(r))!).push(r);
    const best = (rs: MotifResult[]) => rs.reduce((a, b) => (a.p_adj_bonf <= b.p_adj_bonf ? a : b));
    const all = [...byPair.entries()].map(([name, rs]) => ({ name, rs, home: best(rs) }));
    // The strongest pairs of each cluster, so that a cluster with few pairs still shows.
    const picked = clusters.flatMap((c) =>
      all
        .filter((x) => x.home.cluster === c)
        .sort((a, b) => a.home.p_adj_bonf - b.home.p_adj_bonf)
        .slice(0, Math.max(DOT_PER_CLUSTER, Math.floor(DOT_ROWS / Math.max(1, clusters.length)))),
    );
    const shares = rows.map((r) => r.gene_num / r.cluster_genes);
    return {
      all,
      pairs: picked.slice(0, DOT_ROWS * 2),
      shares,
      low: Math.min(...rows.map((r) => logP(r.p_adj_bonf))),
      high: Math.max(...rows.map((r) => logP(r.p_adj_bonf))),
    };
  }, [rows, clusters]);
  // Pairs significant in more than one cluster, the strongest first.
  const shared = useMemo(() => all.filter((x) => x.rs.length > 1).sort((a, b) => b.rs.length - a.rs.length || a.home.p_adj_bonf - b.home.p_adj_bonf), [all]);
  const least = Math.min(...shares);
  const most = Math.max(...shares);
  // Sized between the smallest and largest share on show, so that differences can be seen.
  const radius = (share: number) => 3.5 + 7.5 * (most > least ? (share - least) / (most - least) : 1);
  const strength = (p: number) => 0.25 + (0.75 * (logP(p) - low)) / (high - low || 1);

  // The columns narrow to fit the screen, down to a dot's width; names then slant.
  const frame = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(900);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const ROW = 22;
  const LEFT = Math.min(190, Math.round(Math.max(4, ...pairs.map((p) => p.name.length)) * 6.7 + 20));
  const longestCluster = Math.max(...clusters.map((c) => Math.min(c.length, 22)));
  const fit = (spare: number) => Math.max(38, Math.min(124, Math.floor((room - LEFT - 8 - spare) / Math.max(1, clusters.length))));
  const tilt = longestCluster * 7.2 > fit(0) - 8;
  // A slanted name reaches past its column: keep room for the last one.
  const TAIL = tilt ? Math.max(0, Math.round(longestCluster * 4.2 - fit(0) / 2)) : 0;
  const COL = fit(TAIL);
  const TOP = tilt ? Math.round(26 + longestCluster * 6) : 34;
  const width = LEFT + clusters.length * COL + TAIL;
  const sizes = most > least ? [least, (least + most) / 2, most] : [most];
  const pct = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div ref={frame} className="overflow-x-auto">
          <svg width={width + 8} height={TOP + pairs.length * ROW + 8} className="font-mono text-[11px]" onPointerLeave={() => setHover(null)}>
            {clusters.map((c, j) => (
              <g key={c}>
                <rect x={LEFT + j * COL + 4} y={TOP - 6} width={COL - 8} height={pairs.length * ROW + 10} rx="6" className={j % 2 ? 'fill-transparent' : 'fill-slate-100'} opacity="0.6" />
                <text
                  x={LEFT + j * COL + COL / 2}
                  y={TOP - 14}
                  textAnchor={tilt ? 'start' : 'middle'}
                  transform={tilt ? `rotate(-55 ${LEFT + j * COL + COL / 2} ${TOP - 14})` : undefined}
                  className="fill-slate-900 font-sans text-[12px] font-semibold"
                >
                  {c.length > (tilt ? 22 : 17) ? `${c.slice(0, tilt ? 21 : 16)}…` : c}
                  <title>{c}</title>
                </text>
              </g>
            ))}
            {pairs.map(({ name, rs }, i) => {
              const y = TOP + i * ROW + ROW / 2;
              const on = hover === name || (open && pairName(open) === name);
              return (
                <g key={name} onPointerEnter={() => setHover(name)}>
                  {on && <rect x="0" y={y - ROW / 2} width={width} height={ROW} rx="4" className="fill-primary-50" />}
                  <text x={LEFT - 14} y={y + 4} textAnchor="end" className={on ? 'fill-primary-700 font-semibold' : 'fill-slate-700'}>{name}</text>
                  {clusters.map((c, j) => {
                    const r = rs.find((x) => x.cluster === c);
                    if (!r) return null;
                    const picked = open === r;
                    return (
                      <circle
                        key={c}
                        cx={LEFT + j * COL + COL / 2}
                        cy={y}
                        r={radius(r.gene_num / r.cluster_genes)}
                        fill={colourOf(c)}
                        fillOpacity={strength(r.p_adj_bonf)}
                        stroke={picked ? 'rgb(var(--slate-900))' : colourOf(c)}
                        strokeWidth={picked ? 2 : 1}
                        className="cursor-pointer"
                        onClick={() => setOpen(picked ? null : r)}
                      >
                        <title>{`${name} · ${c}\n${r.gene_num} / ${r.cluster_genes} ${t('viz.dot.genes')} · p.adj ${r.p_adj_bonf.toExponential(1)}`}</title>
                      </circle>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      <Side focus={open}>
        {open ? (
          <PairDetail pair={open} rows={rows} colourOf={colourOf} onOpen={setOpen} onBack={() => setOpen(null)} backLabel={t('viz.side.close')} />
        ) : (
          <>
            <dl className={`${STATS} !mt-0`}>
              <Stat value={all.length} label={t('viz.dot.stat.pairs')} />
              <Stat value={pairs.length} label={t('viz.dot.stat.drawn')} />
              <Stat value={shared.length} label={t('viz.dot.stat.shared')} />
            </dl>

            <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.dot.by_cluster')}</h3>
            <ul className="mt-2 space-y-1.5 text-xs">
              {clusters.map((c) => {
                const n = rows.filter((r) => r.cluster === c).length;
                const home = all.filter((x) => x.home.cluster === c).length;
                return (
                  <li key={c} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_4.5rem] items-center gap-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-slate-900">
                      <i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colourOf(c) }} />
                      <span className="truncate" title={c}>{c}</span>
                    </span>
                    <span className="h-2 rounded-sm bg-slate-100">
                      <i className="block h-2 rounded-sm" style={{ width: `${(100 * n) / Math.max(1, ...clusters.map((x) => rows.filter((r) => r.cluster === x).length))}%`, background: colourOf(c) }} />
                    </span>
                    <span className="mono text-right text-slate-600" title={t('viz.dot.home_tip')}>
                      {n} <span className="text-slate-400">/ {home}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-[11px] text-slate-500">{t('viz.dot.by_cluster.note')}</p>

            {shared.length > 0 && (
              <>
                <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.dot.shared')}</h3>
                <ul className="mt-1 divide-y divide-hairline">
                  {shared.slice(0, 8).map(({ name, rs, home }) => (
                    <li key={name}>
                      <button
                        type="button"
                        onClick={() => setOpen(home)}
                        onPointerEnter={() => setHover(name)}
                        onPointerLeave={() => setHover(null)}
                        className="group flex w-full items-center gap-2 py-1.5 text-left text-xs"
                      >
                        <span className="mono min-w-0 flex-1 truncate text-slate-900 group-hover:text-primary-700">{name}</span>
                        <span className="flex shrink-0 gap-0.5">
                          {clusters.map((c) =>
                            rs.some((r) => r.cluster === c) ? <i key={c} className="h-2 w-2 rounded-full" style={{ background: colourOf(c) }} title={c} /> : null,
                          )}
                        </span>
                        <span className="mono shrink-0 whitespace-nowrap text-right text-slate-600">{home.p_adj_bonf.toExponential(1)} ›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <dl className="mt-5 space-y-4 border-t border-hairline pt-4 text-xs text-slate-600">
              <div>
                <dt className="mb-2 font-medium text-slate-900">{t('viz.dot.size.title')}</dt>
                <dd className="flex items-end gap-5">
                  {sizes.map((share) => (
                    <span key={share} className="flex flex-col items-center gap-1.5">
                      <svg width={radius(share) * 2 + 2} height={radius(share) * 2 + 2} aria-hidden="true">
                        <circle cx={radius(share) + 1} cy={radius(share) + 1} r={radius(share)} className="fill-slate-400" />
                      </svg>
                      <span className="mono">{pct(share)}</span>
                    </span>
                  ))}
                </dd>
                <dd className="mt-2 leading-relaxed">{t('viz.dot.size.body')}</dd>
              </div>
              <div>
                <dt className="mb-2 font-medium text-slate-900">{t('viz.dot.colour.title')}</dt>
                <dd className="flex items-center gap-2">
                  <span className="mono">{low.toFixed(1)}</span>
                  <i className="h-2 w-28 rounded-full bg-gradient-to-r from-slate-500/25 to-slate-500" />
                  <span className="mono">{high.toFixed(1)}</span>
                  <span>-log10(p.adj)</span>
                </dd>
                <dd className="mt-2 leading-relaxed">{t('viz.dot.colour.body')}</dd>
              </div>
              <p className="leading-relaxed">{t('viz.dot.click')}</p>
            </dl>
          </>
        )}
      </Side>
    </div>
  );
}

const NET_NODES = 60;
const LABELLED = 18; // names always shown; the rest appear on hover

interface NetNode {
  id: string;
  /** Significant pairs it takes part in, by cluster. */
  byCluster: Map<string, number>;
  d: number;
  x: number;
  y: number;
  r: number;
}

/** Motifs as nodes and significant pairs as edges, laid out by a small force simulation and fitted to the frame. */
function layout(rows: MotifResult[], width: number, height: number) {
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) {
    for (const m of [r.motif1, r.motif2]) {
      const counts = by.get(m) ?? by.set(m, new Map()).get(m)!;
      counts.set(r.cluster, (counts.get(r.cluster) ?? 0) + 1);
    }
  }
  const degree = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);
  const nodes: NetNode[] = [...by.entries()]
    .map(([id, byCluster]) => ({ id, byCluster, d: degree(byCluster), x: 0, y: 0, r: 0 }))
    .sort((a, b) => b.d - a.d || a.id.localeCompare(b.id))
    .slice(0, NET_NODES);
  nodes.forEach((n, i) => {
    // A spiral start, the strongest in the middle: the same picture every time.
    const angle = i * 2.4;
    const radius = 18 * Math.sqrt(i);
    n.x = Math.cos(angle) * radius;
    n.y = Math.sin(angle) * radius;
    n.r = 4 + Math.sqrt(n.d) * 2.6;
  });
  const at = new Map(nodes.map((n, i) => [n.id, i]));
  const edges = rows.filter((r) => at.has(r.motif1) && at.has(r.motif2)).map((r) => ({ a: at.get(r.motif1)!, b: at.get(r.motif2)!, r }));
  for (let step = 0; step < 400; step++) {
    const cool = 1 - step / 400;
    const force = nodes.map(() => [0, 0]);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x;
        const dy = nodes[i].y - nodes[j].y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        // Repulsion, and a hard push when two circles and their names would touch.
        let push = 900 / (d * d);
        const room = nodes[i].r + nodes[j].r + 14;
        if (d < room) push += (room - d) * 0.5;
        force[i][0] += (dx / d) * push;
        force[i][1] += (dy / d) * push;
        force[j][0] -= (dx / d) * push;
        force[j][1] -= (dy / d) * push;
      }
    }
    for (const { a, b } of edges) {
      const dx = nodes[b].x - nodes[a].x;
      const dy = nodes[b].y - nodes[a].y;
      const d = Math.hypot(dx, dy) || 1;
      const pull = (d - 70) * 0.015;
      force[a][0] += (dx / d) * pull;
      force[a][1] += (dy / d) * pull;
      force[b][0] -= (dx / d) * pull;
      force[b][1] -= (dy / d) * pull;
    }
    nodes.forEach((n, i) => {
      n.x += Math.max(-6, Math.min(6, (force[i][0] - n.x * 0.01) * cool));
      n.y += Math.max(-6, Math.min(6, (force[i][1] - n.y * 0.01) * cool));
    });
  }
  // Fit the drawing to the frame, keeping room for names.
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // Stretched to fill the frame both ways: a network has no shape to keep.
  nodes.forEach((n) => {
    n.x = 70 + ((n.x - minX) / (maxX - minX || 1)) * (width - 140);
    n.y = 44 + ((n.y - minY) / (maxY - minY || 1)) * (height - 74);
  });
  return { nodes, edges };
}

/** The cluster a motif takes part in most often. */
const mainCluster = (n: NetNode) => [...n.byCluster.entries()].sort((a, b) => b[1] - a[1])[0][0];

export function MotifNetwork({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [pair, setPair] = useState<MotifResult | null>(null);
  const [mode, setMode] = useState<'graph' | 'chord' | 'sankey'>('graph');
  // The frame takes the column's width and most of the window's height.
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: Math.max(400, Math.round(element.clientWidth)), height: Math.max(440, Math.min(960, window.innerHeight - 200)) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  const { nodes, edges } = useMemo(() => layout(rows, size.width, size.height), [rows, size.width, size.height]);
  const top = Math.max(1, ...rows.map((r) => logP(r.p_adj_bonf)));
  const focus = hover ?? open;
  const partners = useMemo(() => {
    const set = new Set<string>();
    if (focus) for (const r of rows) if (r.motif1 === focus || r.motif2 === focus) set.add(r.motif1 === focus ? r.motif2 : r.motif1);
    return set;
  }, [rows, focus]);
  const lit = (id: string) => !focus || id === focus || partners.has(id);
  // A phone has room for fewer names; the rest show on a tap.
  const labelled = new Set(nodes.slice(0, size.width < 600 ? 10 : LABELLED).map((n) => n.id));
  const mine = open ? rows.filter((r) => r.motif1 === open || r.motif2 === open).sort((a, b) => a.p_adj_bonf - b.p_adj_bonf) : [];
  const select = (id: string | null) => {
    setPair(null);
    setOpen(id);
  };
  const most = Math.max(1, ...nodes.map((n) => n.d));
  // Over all motifs, not only those drawn.
  const byMotif = useMemo(() => motifTable(rows), [rows]);
  const motifCount = byMotif.length;
  const openCounts = byMotif.find((m) => m.motif === open)?.byCluster;
  // Families by the pairs their motifs take part in: [family, by cluster, total, motifs].
  const families = useMemo(() => {
    const by = new Map<string, { counts: Map<string, number>; total: number; members: string[] }>();
    for (const m of byMotif) {
      const f = by.get(m.family) ?? by.set(m.family, { counts: new Map(), total: 0, members: [] }).get(m.family)!;
      for (const [c, n] of m.byCluster) f.counts.set(c, (f.counts.get(c) ?? 0) + n);
      f.total += m.total;
      f.members.push(m.motif);
    }
    return [...by.entries()].map(([f, v]) => [f, v.counts, v.total, v.members] as const).sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
  }, [byMotif]);

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div ref={frame} className="min-w-0">
        <div className="mb-3 inline-flex rounded-lg bg-slate-100 p-0.5 text-sm" role="group" aria-label={t('viz.net.mode')}>
          {(['graph', 'chord', 'sankey'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1 ${mode === m ? 'bg-surface font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {t(m === 'graph' ? 'viz.net.graph' : m === 'chord' ? 'viz.net.chord' : 'viz.net.sankey')}
            </button>
          ))}
        </div>
        {mode === 'sankey' ? (
          <Sankey rows={rows} focus={focus} colourOf={colourOf} onHover={setHover} onSelect={(id) => select(open === id ? null : id)} />
        ) : mode === 'chord' ? (
          <Chord rows={rows} focus={focus} partners={partners} colourOf={colourOf} onHover={setHover} onSelect={(id) => select(open === id ? null : id)} />
        ) : (
          <svg
            viewBox={`0 0 ${size.width} ${size.height}`}
            className="block h-auto w-full rounded-xl border border-hairline bg-surface font-mono"
            role="img"
            aria-label={t('viz.tabs.network')}
            onPointerLeave={() => setHover(null)}
            onClick={(e) => e.target === e.currentTarget && select(null)}
          >
            {edges.map(({ a, b, r }) => {
              const on = focus && (r.motif1 === focus || r.motif2 === focus);
              return (
                <line
                  key={`${r.cluster}${r.motif_pair}`}
                  x1={nodes[a].x}
                  y1={nodes[a].y}
                  x2={nodes[b].x}
                  y2={nodes[b].y}
                  stroke={colourOf(r.cluster)}
                  strokeWidth={0.6 + (logP(r.p_adj_bonf) / top) * (on ? 4.5 : 3)}
                  strokeOpacity={!focus ? 0.4 : on ? 0.9 : 0.05}
                  strokeLinecap="round"
                />
              );
            })}
            {nodes.map((n) => {
              const on = lit(n.id);
              const centre = n.id === focus;
              const showName = labelled.has(n.id) || (focus && on);
              return (
                <g
                  key={n.id}
                  className="cursor-pointer"
                  opacity={on ? 1 : 0.18}
                  onPointerEnter={() => setHover(n.id)}
                  onClick={() => select(open === n.id ? null : n.id)}
                >
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r}
                    fill={centre ? colourOf(mainCluster(n)) : 'var(--surface)'}
                    stroke={colourOf(mainCluster(n))}
                    strokeWidth={centre ? 2.5 : 1.6}
                  />
                  {showName && (
                    <text
                      x={n.x}
                      y={n.y - n.r - 5}
                      textAnchor="middle"
                      fontSize={n.d >= most / 3 ? 12.5 : 10.5}
                      fontWeight={n.d >= most / 3 || centre ? 700 : 500}
                      className="fill-slate-900"
                      // A halo in the page colour keeps names readable over lines.
                      style={{ paintOrder: 'stroke', stroke: 'var(--surface)', strokeWidth: 4, strokeLinejoin: 'round' }}
                    >
                      {n.id}
                    </text>
                  )}
                  <title>{`${n.id} · ${t('viz.heat.pairs').replace('{n}', String(n.d))}`}</title>
                </g>
              );
            })}
          </svg>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-2">
            <svg width="34" height="16" aria-hidden="true">
              <circle cx="6" cy="8" r="4" className="fill-surface stroke-slate-500" strokeWidth="1.5" />
              <circle cx="24" cy="8" r="7" className="fill-surface stroke-slate-500" strokeWidth="1.5" />
            </svg>
            {t('viz.net.legend.node')}
          </span>
          <span className="inline-flex items-center gap-2">
            <svg width="34" height="12" aria-hidden="true">
              <line x1="2" y1="4" x2="32" y2="4" className="stroke-slate-500" strokeWidth="1" />
              <line x1="2" y1="9" x2="32" y2="9" className="stroke-slate-500" strokeWidth="3.5" />
            </svg>
            {t('viz.net.legend.edge')}
          </span>
          {clusters.map((c) => (
            <span key={c} className="inline-flex items-center gap-1.5">
              <i className="h-0.5 w-4 rounded" style={{ background: colourOf(c) }} />
              {c}
            </span>
          ))}
        </p>
      </div>
      <Side focus={pair ?? open}>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open ?? t('viz.side.close')} />
        ) : open ? (
          <>
            <button type="button" onClick={() => select(null)} className="text-sm text-slate-600 hover:text-slate-900">
              ← {t('viz.net.all')}
            </button>
            <h3 className="mono mt-3 text-xl font-semibold text-slate-900">{open}</h3>
            <p className="mt-1 text-xs text-slate-600">{t('viz.motif.family_of').replace('{f}', family(open))}</p>
            <dl className={STATS}>
              <Stat value={mine.length} label={t('viz.net.stat.pairs')} />
              <Stat value={new Set(mine.map((r) => (r.motif1 === open ? r.motif2 : r.motif1))).size} label={t('viz.net.stat.partners')} />
              <Stat value={mine[0]?.p_adj_bonf.toExponential(1) ?? '–'} label={t('viz.net.stat.best')} />
            </dl>
            <ClusterBar counts={openCounts} clusters={clusters} colourOf={colourOf} />
            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.net.partners')}</h4>
            {clusters
              .filter((c) => mine.some((r) => r.cluster === c))
              .map((c) => {
                const own = mine.filter((r) => r.cluster === c);
                return (
                  <section key={c} className="mt-3">
                    <p className="flex items-center gap-2 text-xs font-medium text-slate-700">
                      <i className="h-2 w-2 rounded-sm" style={{ background: colourOf(c) }} />
                      <span className="truncate">{c}</span>
                      <span className="ml-auto font-normal text-slate-500">{own.length}</span>
                    </p>
                    <ul className="mt-1 divide-y divide-hairline">
                      {own.map((r) => {
                        const other = r.motif1 === open ? r.motif2 : r.motif1;
                        return (
                          <li key={`${r.cluster}${r.motif_pair}`}>
                            <button
                              type="button"
                              onClick={() => setPair(r)}
                              onPointerEnter={() => setHover(other)}
                              onPointerLeave={() => setHover(null)}
                              className="group grid w-full grid-cols-[minmax(0,1fr)_4rem_4.25rem] items-center gap-2 py-1.5 pl-4 text-left text-xs"
                            >
                              <span className="mono truncate text-slate-900 group-hover:text-primary-700">{other}</span>
                              <i className="h-1.5 rounded-full" style={{ width: `${(100 * logP(r.p_adj_bonf)) / top}%`, background: colourOf(r.cluster) }} />
                              <span className="mono text-right text-slate-600">{r.p_adj_bonf.toExponential(1)} ›</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
          </>
        ) : (
          <>
            <dl className={`${STATS} !mt-0`}>
              <Stat value={motifCount} label={t('viz.net.stat.motifs')} />
              <Stat value={rows.length} label={t('viz.net.stat.all_pairs')} />
              <Stat value={families.length} label={t('viz.net.stat.families')} />
            </dl>
            {motifCount > nodes.length && mode === 'graph' && (
              <p className="mt-2 text-[11px] text-slate-500">{t('viz.net.shown').replace('{n}', String(nodes.length))}</p>
            )}
            <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.net.side.title')}</h3>
            <ul className="mt-2 space-y-1.5">
              {nodes.slice(0, 10).map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => select(n.id)}
                    onPointerEnter={() => setHover(n.id)}
                    onPointerLeave={() => setHover(null)}
                    className="group grid w-full grid-cols-[6.5rem_minmax(0,1fr)_2rem] items-center gap-2 text-left text-xs"
                  >
                    <span className="mono truncate text-slate-900 group-hover:text-primary-700">{n.id}</span>
                    <StackBar counts={n.byCluster} clusters={clusters} colourOf={colourOf} width={(100 * n.d) / most} />
                    <span className="mono text-right text-slate-600">{n.d}</span>
                  </button>
                </li>
              ))}
            </ul>
            <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.net.families')}</h3>
            <ul className="mt-2 space-y-1.5">
              {families.slice(0, 6).map(([f, counts, total, members]) => (
                <li key={f} className="grid grid-cols-[6.5rem_minmax(0,1fr)_2rem] items-center gap-2 text-xs" title={members.join(', ')}>
                  <span className="truncate text-slate-900">
                    {f} <span className="text-slate-500">· {members.length}</span>
                  </span>
                  <StackBar counts={counts} clusters={clusters} colourOf={colourOf} width={(100 * total) / families[0][2]} />
                  <span className="mono text-right text-slate-600">{total}</span>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-hairline pt-3 text-[11px] leading-relaxed text-slate-500">{t('viz.net.side.body')}</p>
          </>
        )}
      </Side>
    </div>
  );
}

/** A rough transcription factor family, from the motif name: WRKY45 → WRKY, AHL20_2 → AHL. */
const family = (motif: string) => (/^AT[1-5CM]G\d/i.test(motif) ? 'other' : motif.replace(/[_(].*$/, '').replace(/\d+[A-Z]?$/i, '') || motif);

const CHORD = 800;
const CHORD_FONT = 13; // in drawing units; the drawing is scaled up to the width of the page
const CHORD_CHAR = CHORD_FONT * 0.62; // width of a monospace character

/** Every motif on a ring, grouped by family, and each significant pair as a chord through the middle. */
function Chord({
  rows,
  focus,
  partners,
  colourOf,
  onHover,
  onSelect,
}: {
  rows: MotifResult[];
  focus: string | null;
  partners: Set<string>;
  colourOf: (c: string) => string;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const { order, groups, degree } = useMemo(() => {
    const degree = new Map<string, number>();
    for (const r of rows) for (const m of [r.motif1, r.motif2]) degree.set(m, (degree.get(m) ?? 0) + 1);
    const byFamily = new Map<string, string[]>();
    for (const m of degree.keys()) (byFamily.get(family(m)) ?? byFamily.set(family(m), []).get(family(m))!).push(m);
    const groups = [...byFamily.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    const order = groups.flatMap(([, ms]) => ms.sort((a, b) => degree.get(b)! - degree.get(a)! || a.localeCompare(b)));
    return { order, groups, degree };
  }, [rows]);
  const n = Math.max(order.length, 1);
  const c = CHORD / 2;
  // The ring is as large as the longest motif name allows: every name fits inside the frame.
  const CHORD_R = c - 26 - Math.max(...order.map((m) => m.length), 4) * CHORD_CHAR;
  const angle = new Map(order.map((m, i) => [m, (i / n) * Math.PI * 2 - Math.PI / 2]));
  const at = (a: number, r: number) => [c + Math.cos(a) * r, c + Math.sin(a) * r] as const;
  const top = Math.max(1, ...rows.map((r) => logP(r.p_adj_bonf)));
  const lit = (m: string) => !focus || m === focus || partners.has(m);
  let index = 0;

  return (
    <svg
      viewBox={`0 0 ${CHORD} ${CHORD}`}
      // As wide as the column, but never taller than the window.
      className="mx-auto block aspect-square h-auto w-full max-h-[calc(100svh-8rem)] rounded-xl border border-hairline bg-surface font-mono"
      onPointerLeave={() => onHover(null)}
    >
      {groups.map(([name, ms], k) => {
        const half = Math.PI / n;
        const a0 = (index / n) * Math.PI * 2 - Math.PI / 2 - half + 0.01;
        const a1 = ((index + ms.length) / n) * Math.PI * 2 - Math.PI / 2 - half - 0.01;
        index += ms.length;
        const [x0, y0] = at(a0, CHORD_R + 8);
        const [x1, y1] = at(a1, CHORD_R + 8);
        const big = a1 - a0 > Math.PI ? 1 : 0;
        // Family names sit just inside the ring, the motif names outside it.
        const [tx, ty] = at((a0 + a1) / 2, CHORD_R - 22);
        return (
          <g key={name}>
            <path d={`M${x0} ${y0}A${CHORD_R + 8} ${CHORD_R + 8} 0 ${big} 1 ${x1} ${y1}`} fill="none" className={k % 2 ? 'stroke-slate-300' : 'stroke-slate-500'} strokeWidth="5" />
            {ms.length > 1 && (
              <text
                x={tx}
                y={ty}
                textAnchor="middle"
                dy="4"
                fontSize={CHORD_FONT}
                className="fill-slate-900 font-sans font-bold"
                style={{ paintOrder: 'stroke', stroke: 'var(--surface)', strokeWidth: 4, strokeLinejoin: 'round' }}
              >
                {name}
              </text>
            )}
          </g>
        );
      })}
      {rows.map((r) => {
        const [x1, y1] = at(angle.get(r.motif1)!, CHORD_R);
        const [x2, y2] = at(angle.get(r.motif2)!, CHORD_R);
        const on = focus && (r.motif1 === focus || r.motif2 === focus);
        return (
          <path
            key={`${r.cluster}${r.motif_pair}`}
            d={`M${x1} ${y1}Q${c} ${c} ${x2} ${y2}`}
            fill="none"
            stroke={colourOf(r.cluster)}
            strokeWidth={0.8 + (logP(r.p_adj_bonf) / top) * 3.5}
            strokeOpacity={!focus ? 0.45 : on ? 0.9 : 0.04}
          />
        );
      })}
      {order.map((m) => {
        const a = angle.get(m)!;
        const [x, y] = at(a, CHORD_R);
        const [tx, ty] = at(a, CHORD_R + 16);
        const left = Math.cos(a) < 0;
        const turn = (a * 180) / Math.PI + (left ? 180 : 0);
        return (
          <g key={m} className="cursor-pointer" opacity={lit(m) ? 1 : 0.25} onPointerEnter={() => onHover(m)} onClick={() => onSelect(m)}>
            <circle cx={x} cy={y} r={2.5 + Math.sqrt(degree.get(m)!)} className="fill-slate-900" />
            <text
              transform={`translate(${tx} ${ty}) rotate(${turn})`}
              textAnchor={left ? 'end' : 'start'}
              dy="3.5"
              fontSize={degree.get(m)! >= 5 ? CHORD_FONT : CHORD_FONT - 1.5}
              fontWeight={degree.get(m)! >= 5 ? 600 : 400}
              className={m === focus ? 'fill-slate-900 font-bold' : 'fill-slate-600'}
            >
              {m}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const SANKEY_W = 820;
const SANKEY_H = 760;
const SANKEY_MOTIFS = 24; // the rest of the motifs share one node
const NODE_W = 12;
const COLUMNS = [150, 420, 690];

interface Flow {
  cluster: string;
  family: string;
  motif: string;
  value: number;
}

/**
 * Clusters, transcription factor families and motifs in three columns. A ribbon's width is the
 * number of significant pairs a motif takes part in, in its colour's cluster.
 */
function Sankey({
  rows,
  focus,
  colourOf,
  onHover,
  onSelect,
}: {
  rows: MotifResult[];
  focus: string | null;
  colourOf: (c: string) => string;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [over, setOver] = useState<{ kind: 'cluster' | 'family' | 'motif'; id: string } | null>(null);
  const other = t('viz.sankey.other');
  const layout = useMemo(() => {
    // A pair counts once for each of its two motifs.
    const raw = new Map<string, number>();
    for (const r of rows) for (const m of [r.motif1, r.motif2]) raw.set(`${r.cluster}\t${m}`, (raw.get(`${r.cluster}\t${m}`) ?? 0) + 1);
    const motifTotal = new Map<string, number>();
    for (const [k, v] of raw) motifTotal.set(k.split('\t')[1], (motifTotal.get(k.split('\t')[1]) ?? 0) + v);
    const kept = new Set([...motifTotal.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, SANKEY_MOTIFS).map(([m]) => m));
    // A motif shown on its own always has its own family; the rest fall into "other" together.
    const keptFamilies = new Set([...kept].map(family));

    const flows: Flow[] = [];
    const add = (cluster: string, fam: string, motif: string, value: number) => {
      const f = flows.find((x) => x.cluster === cluster && x.family === fam && x.motif === motif);
      if (f) f.value += value;
      else flows.push({ cluster, family: fam, motif, value });
    };
    for (const [k, v] of raw) {
      const [cluster, m] = k.split('\t');
      add(cluster, kept.has(m) && keptFamilies.has(family(m)) ? family(m) : other, kept.has(m) ? m : other, v);
    }
    const sum = (pick: (f: Flow) => boolean) => flows.filter(pick).reduce((s, f) => s + f.value, 0);
    const clusters = [...new Set(flows.map((f) => f.cluster))].sort();
    const families = [...new Set(flows.map((f) => f.family))].sort((a, b) => (a === other ? 1 : b === other ? -1 : sum((f) => f.family === b) - sum((f) => f.family === a)));
    // Motifs under their family's order; the shared "other" node comes last.
    const named = families.flatMap((fam) =>
      [...new Set(flows.filter((f) => f.family === fam && f.motif !== other).map((f) => f.motif))].sort(
        (a, b) => sum((f) => f.motif === b) - sum((f) => f.motif === a),
      ),
    );
    const motifs = flows.some((f) => f.motif === other) ? [...named, other] : named;
    const total = sum(() => true) || 1;

    // One scale for all three columns, so that a ribbon is as wide at both ends: the column
    // with the most nodes sets it, the others spread their nodes out and are centred.
    const MIN_GAP = 6;
    const room = SANKEY_H - 40;
    const scale = Math.min(...[clusters, families, motifs].map((ids) => (room - MIN_GAP * (ids.length - 1)) / total));
    const place = (ids: string[], value: (id: string) => number) => {
      const used = total * scale;
      const gap = ids.length > 1 ? Math.min(28, (room - used) / (ids.length - 1)) : 0;
      let y = 20 + (room - used - gap * (ids.length - 1)) / 2;
      return {
        scale,
        nodes: new Map(
          ids.map((id) => {
            const h = value(id) * scale;
            const node = { y, h };
            y += h + gap;
            return [id, node];
          }),
        ),
      };
    };
    const c = place(clusters, (id) => sum((f) => f.cluster === id));
    const fam = place(families, (id) => sum((f) => f.family === id));
    const mot = place(motifs, (id) => sum((f) => f.motif === id));
    return { flows, clusters, families, motifs, c, fam, mot };
  }, [rows, other]);

  const { flows, clusters, families, motifs, c, fam, mot } = layout;
  const lit = (f: Flow) =>
    over
      ? (over.kind === 'cluster' && f.cluster === over.id) || (over.kind === 'family' && f.family === over.id) || (over.kind === 'motif' && f.motif === over.id)
      : focus
        ? f.motif === focus
        : true;
  const ribbon = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    const mid = (x0 + x1) / 2;
    return `M${x0} ${y0}C${mid} ${y0} ${mid} ${y1} ${x1} ${y1}L${x1} ${y1 + h}C${mid} ${y1 + h} ${mid} ${y0 + h} ${x0} ${y0 + h}Z`;
  };

  // Stack the ribbons on each node, in the order of the column they come from or go to.
  const out = new Map<string, number>();
  const into = new Map<string, number>();
  const take = (store: Map<string, number>, key: string, start: number, h: number) => {
    const y = store.get(key) ?? start;
    store.set(key, y + h);
    return y;
  };
  const left: JSX.Element[] = [];
  for (const cl of clusters) {
    for (const f of families) {
      const value = flows.filter((x) => x.cluster === cl && x.family === f).reduce((s, x) => s + x.value, 0);
      if (!value) continue;
      const h = value * c.scale;
      const y0 = take(out, `c${cl}`, c.nodes.get(cl)!.y, h);
      const y1 = take(into, `f${f}`, fam.nodes.get(f)!.y, h);
      const on = flows.some((x) => x.cluster === cl && x.family === f && lit(x));
      left.push(
        <path key={`${cl}${f}`} d={ribbon(COLUMNS[0] + NODE_W, y0, COLUMNS[1], y1, h)} fill={colourOf(cl)} fillOpacity={on ? 0.55 : 0.08} className="transition-[fill-opacity] duration-300" />,
      );
    }
  }
  const right: JSX.Element[] = [];
  for (const f of families) {
    for (const m of motifs) {
      for (const cl of clusters) {
        const flow = flows.find((x) => x.cluster === cl && x.family === f && x.motif === m);
        if (!flow) continue;
        const h = flow.value * fam.scale;
        const y0 = take(out, `f${f}`, fam.nodes.get(f)!.y, h);
        const y1 = take(into, `m${m}`, mot.nodes.get(m)!.y, h);
        right.push(
          <path key={`${f}${m}${cl}`} d={ribbon(COLUMNS[1] + NODE_W, y0, COLUMNS[2], y1, h)} fill={colourOf(cl)} fillOpacity={lit(flow) ? 0.55 : 0.08} className="transition-[fill-opacity] duration-300" />,
        );
      }
    }
  }
  const column = (kind: 'cluster' | 'family' | 'motif', ids: string[], nodes: Map<string, { y: number; h: number }>, x: number, side: 'left' | 'right') =>
    ids.map((id) => {
      const { y, h } = nodes.get(id)!;
      const active = (over?.kind === kind && over.id === id) || (kind === 'motif' && focus === id);
      return (
        <g
          key={`${kind}${id}`}
          className={kind === 'motif' && id !== other ? 'cursor-pointer' : 'cursor-default'}
          onPointerEnter={() => {
            setOver({ kind, id });
            if (kind === 'motif') onHover(id);
          }}
          onClick={() => kind === 'motif' && id !== other && onSelect(id)}
        >
          <rect x={x} y={y} width={NODE_W} height={Math.max(1.5, h)} rx="2" fill={kind === 'cluster' ? colourOf(id) : 'rgb(var(--slate-700))'} />
          <text
            x={side === 'left' ? x - 8 : x + NODE_W + 8}
            y={y + h / 2 + 4}
            textAnchor={side === 'left' ? 'end' : 'start'}
            fontSize={kind === 'motif' ? 11 : 12.5}
            fontWeight={active || kind !== 'motif' ? 700 : 500}
            className={`${kind === 'motif' ? 'font-mono' : 'font-sans'} fill-slate-900`}
            // A halo in the background colour keeps names readable over ribbons.
            style={{ paintOrder: 'stroke', stroke: 'var(--surface)', strokeWidth: 4, strokeLinejoin: 'round' }}
          >
            {id}
          </text>
        </g>
      );
    });

  return (
    <svg
      viewBox={`0 0 ${SANKEY_W} ${SANKEY_H}`}
      className="h-auto w-full max-w-[60rem] rounded-xl border border-hairline bg-surface"
      onPointerLeave={() => {
        setOver(null);
        onHover(null);
      }}
    >
      {left}
      {right}
      {column('cluster', clusters, c.nodes, COLUMNS[0], 'left')}
      {column('family', families, fam.nodes, COLUMNS[1], 'left')}
      {column('motif', motifs, mot.nodes, COLUMNS[2], 'right')}
      {[t('viz.sankey.clusters'), t('viz.sankey.families'), 'Motif'].map((label, i) => (
        <text key={label} x={COLUMNS[i] + NODE_W / 2} y="12" textAnchor="middle" className="fill-slate-500 font-sans text-[11px]">
          {label}
        </text>
      ))}
    </svg>
  );
}

/** How a motif's pairs split over the clusters. */
function ClusterBar({ counts, clusters, colourOf }: { counts?: Map<string, number>; clusters: string[]; colourOf: (c: string) => string }) {
  if (!counts) return null;
  return (
    <div className="mt-3">
      <div className="flex h-2 overflow-hidden rounded-full">
        {clusters.map((c) => (counts.get(c) ? <i key={c} style={{ flex: counts.get(c), background: colourOf(c) }} /> : null))}
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
        {clusters.map((c) =>
          counts.get(c) ? (
            <span key={c}>
              <i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(c) }} />
              {c} <span className="mono">{counts.get(c)}</span>
            </span>
          ) : null,
        )}
      </p>
    </div>
  );
}

export const GENES_PER_CLUSTER = 15;
const GENES_TOGETHER = 30;

/** For each cluster, the genes that carry the most significant pairs: candidates to test first. */
export function geneRanking(rows: MotifResult[], cluster: string) {
  const count = new Map<string, MotifResult[]>();
  for (const r of rows) {
    if (r.cluster !== cluster) continue;
    for (const g of r.genes) if (g) (count.get(g) ?? count.set(g, []).get(g)!).push(r);
  }
  return [...count.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

/** An Arabidopsis locus, which TAIR can show. */
const TAIR = /^AT[1-5CM]G\d{5}$/i;

export function GeneRanking({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<{ gene: string; cluster: string } | null>(null);
  const [pair, setPair] = useState<MotifResult | null>(null);
  const [copied, setCopied] = useState(false);
  // Each cluster ranked on its own, or all clusters' genes in one ranking.
  const [merged, setMerged] = useState(false);
  const ranked = useMemo(() => clusters.map((c) => ({ cluster: c, genes: geneRanking(rows, c) })), [rows, clusters]);
  const together = useMemo(() => {
    const count = new Map<string, MotifResult[]>();
    for (const r of rows) for (const g of r.genes) if (g) (count.get(g) ?? count.set(g, []).get(g)!).push(r);
    return [...count.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [rows]);
  // The cluster a gene's pairs come from; the gene list puts each gene in one cluster.
  const home = (pairs: MotifResult[]) => {
    const n = new Map<string, number>();
    for (const r of pairs) n.set(r.cluster, (n.get(r.cluster) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  };
  const pairsOf = useMemo(() => {
    const n = new Map<string, number>();
    for (const r of rows) n.set(r.cluster, (n.get(r.cluster) ?? 0) + 1);
    return n;
  }, [rows]);
  const topOf = new Map<string, number>();
  for (const [, pairs] of together.slice(0, GENES_TOGETHER)) topOf.set(home(pairs), (topOf.get(home(pairs)) ?? 0) + 1);
  // Genes near the top in more than one cluster are worth a mark.
  const inTops = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const { cluster, genes } of ranked) for (const [g] of genes.slice(0, GENES_PER_CLUSTER)) seen.set(g, [...(seen.get(g) ?? []), cluster]);
    return seen;
  }, [ranked]);
  const shared = [...inTops.entries()].filter(([, cs]) => cs.length > 1);
  // A motif picked in a gene's detail narrows its pairs to those with it.
  const [motifPick, setMotifPick] = useState<string | null>(null);
  const [copiedTop, setCopiedTop] = useState(false);
  // All genes of each cluster, and how many of them carry a significant pair.
  const clusterSize = useMemo(() => new Map(rows.map((r) => [r.cluster, r.cluster_genes])), [rows]);
  const pick = (gene: string, cluster: string) => {
    setPair(null);
    setCopied(false);
    setMotifPick(null);
    setOpen(open?.gene === gene && open.cluster === cluster ? null : { gene, cluster });
  };

  // An empty cluster means the gene was picked from the ranking of all clusters together.
  const mine = useMemo(
    () =>
      !open
        ? []
        : open.cluster
          ? ranked.find((x) => x.cluster === open.cluster)?.genes.find(([g]) => g === open.gene)?.[1] ?? []
          : together.find(([g]) => g === open.gene)?.[1] ?? [],
    [open, ranked, together],
  );
  const motifs = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of mine) for (const m of [r.motif1, r.motif2]) count.set(m, (count.get(m) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [mine]);
  const top = Math.max(1, ...mine.map((r) => logP(r.p_adj_bonf)));
  // Where the gene stands in the ranking it was picked from.
  const rank = (() => {
    if (!open) return null;
    const list = open.cluster ? ranked.find((x) => x.cluster === open.cluster)?.genes ?? [] : together;
    const at = list.findIndex(([g]) => g === open.gene);
    return at < 0 ? null : ([at + 1, list.length] as const);
  })();
  const elsewhere = open?.cluster ? ranked.filter((x) => x.cluster !== open.cluster && x.genes.some(([g]) => g === open.gene)) : [];
  const split = open && !open.cluster ? clusters.map((c) => [c, mine.filter((r) => r.cluster === c).length] as const).filter(([, n]) => n > 0) : [];

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div className="mb-5 inline-flex rounded-lg bg-slate-100 p-0.5 text-sm" role="group" aria-label={t('viz.gene.mode')}>
          {([false, true] as const).map((m) => (
            <button
              key={String(m)}
              type="button"
              aria-pressed={merged === m}
              onClick={() => {
                setMerged(m);
                setOpen(null);
                setPair(null);
              }}
              className={`rounded-md px-3 py-1 ${merged === m ? 'bg-surface font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {t(m ? 'viz.gene.together' : 'viz.gene.apart')}
            </button>
          ))}
        </div>
        {merged ? (
          <section>
            <h3 className="mb-3 flex items-baseline gap-2 border-b border-hairline pb-2 text-sm font-semibold text-slate-900">
              {t('viz.gene.all_clusters')}
              <span className="ml-auto text-xs font-normal text-slate-500">{t('viz.gene.count').replace('{n}', String(together.length))}</span>
            </h3>
            <p className="mb-3 text-xs leading-relaxed text-slate-600">{t('viz.gene.together_note')}</p>
            <p className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
              {clusters.map((c) => (
                <span key={c} className="inline-flex items-center gap-1.5">
                  <i className="h-2.5 w-2.5 rounded-sm" style={{ background: colourOf(c) }} />
                  {c}
                  <span className="mono text-slate-500">
                    {t('viz.gene.together_pairs').replace('{n}', String(pairsOf.get(c) ?? 0))}
                    {' · '}
                    {t('viz.gene.together_top').replace('{n}', String(topOf.get(c) ?? 0))}
                  </span>
                </span>
              ))}
            </p>
            <ol className="space-y-0.5">
              {together.slice(0, GENES_TOGETHER).map(([gene, pairs], i) => {
                const on = open?.gene === gene && !open.cluster;
                const most = together[0][1].length;
                return (
                  <li key={gene}>
                    <button
                      type="button"
                      onClick={() => pick(gene, '')}
                      className={`grid w-full grid-cols-[1.5rem_6.75rem_minmax(0,1fr)_1.75rem] items-center gap-2 rounded px-1 py-0.5 text-left text-xs ${on ? 'bg-primary-50' : 'hover:bg-slate-100'}`}
                    >
                      <span className="mono text-right text-slate-400">{i + 1}</span>
                      <span className={`mono truncate ${on ? 'font-semibold text-primary-700' : 'text-slate-900'}`}>{gene}</span>
                      {/* A gene sits in one cluster of the list, so its bar takes that cluster's colour. */}
                      <span
                        className="h-2.5 rounded-sm"
                        style={{ width: `${(100 * pairs.length) / most}%`, background: colourOf(home(pairs)), opacity: open && !on ? 0.3 : 0.85 }}
                        title={home(pairs)}
                      />
                      <span className="mono text-right text-slate-600">{pairs.length}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        ) : (
      <div className="grid min-w-0 gap-x-10 gap-y-8 md:grid-cols-2">
        {ranked.map(({ cluster, genes }) => {
          const most = genes[0]?.[1].length ?? 1;
          return (
            <section key={cluster} className="min-w-0">
              <h3 className="mb-3 flex items-baseline gap-2 border-b border-hairline pb-2 text-sm font-semibold text-slate-900">
                <i className="h-2.5 w-2.5 shrink-0 self-center rounded-sm" style={{ background: colourOf(cluster) }} />
                <span className="truncate" title={cluster}>{cluster}</span>
                <span className="ml-auto shrink-0 text-xs font-normal text-slate-500">{t('viz.gene.count').replace('{n}', String(genes.length))}</span>
              </h3>
              {genes.length === 0 ? (
                <p className="text-xs text-slate-500">{t('viz.gene.none')}</p>
              ) : (
                <ol className="space-y-0.5">
                  {genes.slice(0, GENES_PER_CLUSTER).map(([gene, pairs], i) => {
                    const on = open?.gene === gene && open.cluster === cluster;
                    const multi = (inTops.get(gene)?.length ?? 0) > 1;
                    return (
                      <li key={gene}>
                        <button
                          type="button"
                          onClick={() => pick(gene, cluster)}
                          className={`group grid w-full grid-cols-[1.25rem_6.75rem_minmax(0,1fr)_1.75rem] items-center gap-2 rounded px-1 py-0.5 text-left text-xs ${
                            on ? 'bg-primary-50' : 'hover:bg-slate-100'
                          }`}
                        >
                          <span className="mono text-right text-slate-400">{i + 1}</span>
                          <span className={`mono flex items-center gap-1 truncate ${on ? 'font-semibold text-primary-700' : 'text-slate-900'}`}>
                            {gene}
                            {multi && <span className="text-[10px] text-primary-700" title={t('viz.gene.multi')}>◆</span>}
                          </span>
                          <span className="h-2.5 rounded-sm" style={{ width: `${(100 * pairs.length) / most}%`, background: colourOf(cluster), opacity: open && !on ? 0.3 : 0.85 }} />
                          <span className="mono text-right text-slate-600">{pairs.length}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          );
        })}
      </div>
        )}
      </div>
      <Side focus={pair ?? open}>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open?.gene ?? t('viz.side.close')} />
        ) : open ? (
          <>
            <button type="button" onClick={() => setOpen(null)} className="text-sm text-slate-600 hover:text-slate-900">
              ← {t('viz.gene.all')}
            </button>
            <div className="mt-3 flex items-center gap-2">
              <h3 className="mono text-xl font-semibold text-slate-900">{open.gene}</h3>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(open.gene).then(() => setCopied(true))}
                className="rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                {t(copied ? 'viz.panel.copied' : 'viz.gene.copy')}
              </button>
            </div>
            {TAIR.test(open.gene) && (
              <a
                href={`https://www.arabidopsis.org/locus?name=${encodeURIComponent(open.gene)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-block text-xs text-primary-700 hover:underline"
              >
                {t('viz.gene.tair')} ↗
              </a>
            )}
            <dl className={STATS}>
              <Stat value={mine.length} label={t('viz.gene.pairs')} />
              <Stat value={motifs.length} label={t('viz.gene.motifs')} />
              <Stat value={rank ? `${rank[0]} / ${rank[1]}` : '–'} label={t('viz.gene.rank')} />
            </dl>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
              {open.cluster ? (
                <span>
                  <i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(open.cluster) }} />
                  {open.cluster}
                </span>
              ) : (
                split.map(([c, n]) => (
                  <span key={c}>
                    <i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(c) }} />
                    {c} <span className="mono">{n}</span>
                  </span>
                ))
              )}
              {elsewhere.map(({ cluster, genes }) => (
                <button key={cluster} type="button" onClick={() => pick(open.gene, cluster)} className="hover:text-slate-900">
                  · {t('viz.gene.also').replace('{c}', cluster).replace('{n}', String(genes.find(([g]) => g === open.gene)?.[1].length ?? 0))}
                </button>
              ))}
            </p>
            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.gene.motif_list')}</h4>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {motifs.map(([m, n]) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={motifPick === m}
                  onClick={() => setMotifPick(motifPick === m ? null : m)}
                  className={`mono rounded-full border px-2 py-0.5 text-[11px] ${motifPick === m ? 'border-primary-700 bg-primary-50 text-primary-700' : 'border-hairline bg-surface text-slate-700 hover:border-slate-400'}`}
                >
                  {m} <span className="text-slate-400">{n}</span>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">{t('viz.gene.motif_hint')}</p>
            <h4 className="mt-5 flex items-baseline gap-2 text-sm font-semibold text-slate-900">
              {t('viz.gene.pair_list')}
              <span className="text-xs font-normal text-slate-500">{motifPick ? t('viz.gene.with').replace('{m}', motifPick) : mine.length}</span>
            </h4>
            <ul className="mt-2 divide-y divide-hairline">
              {mine
                .filter((r) => !motifPick || r.motif1 === motifPick || r.motif2 === motifPick)
                .sort((a, b) => a.p_adj_bonf - b.p_adj_bonf)
                .map((r) => (
                  <li key={r.motif_pair}>
                    <button
                      type="button"
                      onClick={() => setPair(r)}
                      className="group grid w-full grid-cols-[minmax(0,1fr)_3.5rem_4.25rem] items-center gap-2 py-1.5 text-left text-xs"
                    >
                      <span className="mono truncate text-slate-900 group-hover:text-primary-700">{r.motif1} × {r.motif2}</span>
                      <i className="h-1.5 rounded-full" style={{ width: `${(100 * logP(r.p_adj_bonf)) / top}%`, background: colourOf(r.cluster) }} />
                      <span className="mono whitespace-nowrap text-right text-slate-600">{r.p_adj_bonf.toExponential(1)} ›</span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        ) : (
          <>
            <dl className={`${STATS} !mt-0`}>
              <Stat value={together.length} label={t('viz.gene.stat.genes')} />
              <Stat value={`${((100 * together.length) / Math.max(1, clusters.reduce((n, c) => n + (clusterSize.get(c) ?? 0), 0))).toFixed(0)}%`} label={t('viz.gene.stat.share')} />
              <Stat value={together[0]?.[1].length ?? '–'} label={t('viz.gene.stat.most')} />
            </dl>
            <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.gene.side.title')}</h3>
            <ul className="mt-2 space-y-3 text-xs">
              {ranked.map(({ cluster, genes }) => {
                const best = genes[0];
                const size = clusterSize.get(cluster) ?? 0;
                return (
                  <li key={cluster}>
                    <p className="flex items-center gap-2">
                      <i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colourOf(cluster) }} />
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-900" title={cluster}>{cluster}</span>
                      {best && (
                        <button type="button" onClick={() => pick(best[0], merged ? '' : cluster)} className="mono text-slate-900 hover:text-primary-700">
                          {best[0]} <span className="text-slate-500">{best[1].length}</span>
                        </button>
                      )}
                    </p>
                    <p className="mt-1 flex items-center gap-2 pl-4 text-[11px] text-slate-500">
                      <span className="h-1.5 flex-1 rounded-full bg-slate-100">
                        <i className="block h-1.5 rounded-full" style={{ width: `${size ? (100 * genes.length) / size : 0}%`, background: colourOf(cluster) }} />
                      </span>
                      <span className="mono shrink-0">{t('viz.gene.covered').replace('{n}', String(genes.length)).replace('{m}', String(size))}</span>
                    </p>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={() => {
                const list = merged ? together.slice(0, GENES_TOGETHER).map(([g]) => g) : ranked.flatMap(({ genes }) => genes.slice(0, GENES_PER_CLUSTER).map(([g]) => g));
                navigator.clipboard?.writeText([...new Set(list)].join('\n')).then(() => setCopiedTop(true));
              }}
              className="btn-secondary mt-4 w-full py-1.5 text-xs"
            >
              {copiedTop ? t('viz.panel.copied') : t('viz.gene.copy_top').replace('{n}', String(merged ? GENES_TOGETHER : GENES_PER_CLUSTER))}
            </button>
            {shared.length > 0 && (
              <>
                <h4 className="mt-5 text-sm font-semibold text-slate-900">
                  <span className="mr-1 text-primary-700">◆</span>
                  {t('viz.gene.shared')}
                </h4>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {shared.map(([g, cs]) => (
                    <li key={g} className="flex items-center gap-2">
                      <button type="button" onClick={() => pick(g, cs[0])} className="mono text-slate-900 hover:text-primary-700">{g}</button>
                      <span className="flex gap-1">
                        {cs.map((c) => (
                          <i key={c} className="h-2 w-2 rounded-sm" style={{ background: colourOf(c) }} title={c} />
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-5 border-t border-hairline pt-3 text-[11px] leading-relaxed text-slate-500">{t('viz.gene.side.body')}</p>
          </>
        )}
      </Side>
    </div>
  );
}

interface MotifRow {
  motif: string;
  family: string;
  /** Significant pairs it takes part in, by cluster. */
  byCluster: Map<string, number>;
  total: number;
  best: MotifResult;
}

/** Every motif of the significant pairs, from their own side: where, how often, with whom. */
export function motifTable(rows: MotifResult[]): MotifRow[] {
  const by = new Map<string, MotifRow>();
  for (const r of rows) {
    for (const m of [r.motif1, r.motif2]) {
      const row = by.get(m) ?? by.set(m, { motif: m, family: family(m), byCluster: new Map(), total: 0, best: r }).get(m)!;
      row.byCluster.set(r.cluster, (row.byCluster.get(r.cluster) ?? 0) + 1);
      row.total += 1;
      if (r.p_adj_bonf < row.best.p_adj_bonf) row.best = r;
    }
  }
  return [...by.values()];
}

type MotifSort = 'total' | 'p' | 'motif' | 'family';

export function MotifTable({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<MotifSort>('total');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [pair, setPair] = useState<MotifResult | null>(null);
  // A motif pointed at in the panel, marked in the table.
  const [glow, setGlow] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (key: string, list: string[]) => navigator.clipboard?.writeText(list.join('\n')).then(() => setCopied(key));
  const table = useMemo(() => motifTable(rows), [rows]);
  const clusterSize = useMemo(() => new Map(rows.map((r) => [r.cluster, r.cluster_genes])), [rows]);
  const shared = useMemo(() => table.filter((m) => m.byCluster.size > 1).sort((a, b) => b.byCluster.size - a.byCluster.size || b.total - a.total), [table]);
  const select = (motif: string | null) => {
    setPair(null);
    setCopied(null);
    setGlow(null);
    setOpen(motif);
  };
  // A motif's row: the panel points at it, the table marks it.
  const point = (motif: string) => ({ onPointerEnter: () => setGlow(motif), onPointerLeave: () => setGlow(null) });
  const most = Math.max(1, ...table.flatMap((m) => [...m.byCluster.values()]));
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? table.filter((m) => m.motif.toLowerCase().includes(q) || m.family.toLowerCase().includes(q)) : [...table];
    const by: Record<MotifSort, (a: MotifRow, b: MotifRow) => number> = {
      total: (a, b) => b.total - a.total || a.best.p_adj_bonf - b.best.p_adj_bonf,
      p: (a, b) => a.best.p_adj_bonf - b.best.p_adj_bonf,
      motif: (a, b) => a.motif.localeCompare(b.motif),
      family: (a, b) => a.family.localeCompare(b.family) || b.total - a.total,
    };
    return list.sort(by[sort]);
  }, [table, query, sort]);
  const picked = table.find((m) => m.motif === open);
  const mine = open ? rows.filter((r) => r.motif1 === open || r.motif2 === open).sort((a, b) => a.p_adj_bonf - b.p_adj_bonf) : [];
  const kin = picked ? table.filter((m) => m.family === picked.family && m.motif !== picked.motif).sort((a, b) => b.total - a.total) : [];
  const head = (key: MotifSort, label: string, className = '') => (
    <th className={`!px-2 ${className}`}>
      <button type="button" onClick={() => setSort(key)} className={`hover:text-slate-900 ${sort === key ? 'font-semibold text-slate-900' : ''}`}>
        {label}
        {sort === key && ' ↓'}
      </button>
    </th>
  );

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-600">{t('viz.motif.note').replace('{n}', String(table.length))}</p>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('viz.motif.search')}
            aria-label={t('viz.motif.search')}
            className="input-field w-56 py-1.5 text-sm"
          />
        </div>
        <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="data-table text-xs">
            <thead>
              <tr>
                {head('motif', 'Motif', '!pl-4')}
                {head('family', t('viz.motif.family'))}
                {clusters.map((c) => (
                  <th key={c} className="!px-1 text-center" title={c}>
                    <i className="mx-auto block h-2 w-6 rounded-sm" style={{ background: colourOf(c) }} />
                  </th>
                ))}
                {head('total', t('viz.motif.pairs'), 'text-right')}
                <th className="!px-2">{t('viz.motif.best')}</th>
                {head('p', 'p.adj', 'text-right !pr-4')}
              </tr>
            </thead>
            <tbody>
              {shown.map((m) => {
                const on = m.motif === open;
                const partner = m.best.motif1 === m.motif ? m.best.motif2 : m.best.motif1;
                return (
                  <tr
                    key={m.motif}
                    onClick={() => select(on ? null : m.motif)}
                    className={`cursor-pointer transition-colors ${on ? 'bg-primary-50' : glow === m.motif ? 'bg-slate-100' : 'hover:bg-slate-50'}`}
                  >
                    <td className="mono !py-2 !pl-4 font-medium text-slate-900">{m.motif}</td>
                    <td className="!px-2 !py-2 text-slate-600">{m.family}</td>
                    {clusters.map((c) => {
                      const n = m.byCluster.get(c) ?? 0;
                      return (
                        <td key={c} className="!px-1 !py-1.5 text-center">
                          {n ? (
                            <span
                              className="mono inline-flex h-6 w-8 items-center justify-center rounded text-[11px] font-semibold"
                              style={{ background: `${colourOf(c)}${Math.round(40 + 200 * (n / most)).toString(16).padStart(2, '0')}`, color: n / most > 0.5 ? '#fff' : undefined }}
                              title={`${c} · ${n}`}
                            >
                              {n}
                            </span>
                          ) : (
                            <span className="text-slate-300">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="mono !px-2 !py-2 text-right font-semibold text-slate-900">{m.total}</td>
                    <td className="mono !px-2 !py-2 text-slate-600">
                      <i className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(m.best.cluster) }} />
                      {partner}
                    </td>
                    <td className="mono !py-2 !pl-2 !pr-4 text-right text-slate-600">{m.best.p_adj_bonf.toExponential(1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <Side focus={pair ?? open}>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open ?? t('viz.side.close')} />
        ) : picked ? (
          <>
            <button type="button" onClick={() => select(null)} className="text-sm text-slate-600 hover:text-slate-900">
              ← {t('viz.motif.all')}
            </button>
            <h3 className="mono mt-3 text-xl font-semibold text-slate-900">{picked.motif}</h3>
            <p className="mt-1 text-xs text-slate-600">{t('viz.motif.family_of').replace('{f}', picked.family)}</p>
            <dl className={STATS}>
              <Stat value={picked.total} label={t('viz.net.stat.pairs')} />
              <Stat value={new Set(mine.map((r) => (r.motif1 === open ? r.motif2 : r.motif1))).size} label={t('viz.net.stat.partners')} />
              <Stat value={picked.best.p_adj_bonf.toExponential(1)} label={t('viz.net.stat.best')} />
            </dl>
            <ClusterBar counts={picked.byCluster} clusters={clusters} colourOf={colourOf} />

            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.motif.genes')}</h4>
            <ul className="mt-2 space-y-2 text-xs">
              {clusters
                .filter((c) => picked.byCluster.has(c))
                .map((c) => {
                  const genes = [...new Set(mine.filter((r) => r.cluster === c).flatMap((r) => r.genes).filter(Boolean))].sort();
                  const size = clusterSize.get(c) ?? 0;
                  return (
                    <li key={c}>
                      <p className="flex items-center gap-2">
                        <i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colourOf(c) }} />
                        <span className="min-w-0 flex-1 truncate text-slate-700" title={c}>{c}</span>
                        <span className="mono text-slate-900">
                          {genes.length}
                          <span className="text-slate-500"> / {size}</span>
                        </span>
                        <button type="button" onClick={() => copy(`g${c}`, genes)} className="font-medium text-primary-700 hover:underline">
                          {copied === `g${c}` ? t('viz.panel.copied') : t('viz.motif.copy')}
                        </button>
                      </p>
                      <span className="mt-1 ml-4 block h-1.5 rounded-full bg-slate-100">
                        <i className="block h-1.5 rounded-full" style={{ width: `${size ? (100 * genes.length) / size : 0}%`, background: colourOf(c) }} />
                      </span>
                    </li>
                  );
                })}
            </ul>
            <p className="mt-1.5 text-[11px] text-slate-500">{t('viz.motif.genes.note')}</p>

            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.net.partners')}</h4>
            {clusters
              .filter((c) => picked.byCluster.has(c))
              .map((c) => (
                <section key={c} className="mt-2">
                  <p className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    <i className="h-2 w-2 rounded-sm" style={{ background: colourOf(c) }} />
                    <span className="truncate">{c}</span>
                    <span className="ml-auto font-normal text-slate-500">{picked.byCluster.get(c)}</span>
                  </p>
                  <ul className="mt-1 divide-y divide-hairline">
                    {mine
                      .filter((r) => r.cluster === c)
                      .map((r) => {
                        const other = r.motif1 === open ? r.motif2 : r.motif1;
                        return (
                          <li key={`${r.cluster}${r.motif_pair}`}>
                            <button type="button" onClick={() => setPair(r)} {...point(other)} className="group flex w-full items-center gap-2 py-1.5 pl-4 text-left text-xs">
                              <span className="mono min-w-0 flex-1 truncate text-slate-900 group-hover:text-primary-700">{other}</span>
                              <span className="mono shrink-0 whitespace-nowrap text-slate-600">{r.p_adj_bonf.toExponential(1)} ›</span>
                            </button>
                          </li>
                        );
                      })}
                  </ul>
                </section>
              ))}

            {picked.family !== 'other' && kin.length > 0 && (
              <>
                <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.motif.kin').replace('{f}', picked.family)}</h4>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {kin.map((m) => (
                    <button
                      key={m.motif}
                      type="button"
                      onClick={() => select(m.motif)}
                      {...point(m.motif)}
                      className="mono rounded-full border border-hairline bg-surface px-2 py-0.5 text-[11px] text-slate-700 hover:border-primary-700"
                    >
                      {m.motif} <span className="text-slate-400">{m.total}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <dl className={`${STATS} !mt-0`}>
              <Stat value={table.length} label={t('viz.net.stat.motifs')} />
              <Stat value={table.length - shared.length} label={t('viz.motif.stat.one')} />
              <Stat value={shared.length} label={t('viz.motif.stat.shared')} />
            </dl>

            <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.motif.side.title')}</h3>
            <ul className="mt-2 space-y-3 text-xs">
              {clusters.map((c) => {
                const only = table.filter((m) => m.byCluster.size === 1 && m.byCluster.has(c)).sort((a, b) => b.total - a.total);
                return (
                  <li key={c}>
                    <p className="flex items-center gap-2 text-slate-700">
                      <i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colourOf(c) }} />
                      <span className="min-w-0 flex-1 truncate font-medium">{c}</span>
                      <span className="text-slate-500">{t('viz.motif.only').replace('{n}', String(only.length))}</span>
                      {only.length > 0 && (
                        <button type="button" onClick={() => copy(`o${c}`, only.map((m) => m.motif))} className="font-medium text-primary-700 hover:underline">
                          {copied === `o${c}` ? t('viz.panel.copied') : t('viz.motif.copy')}
                        </button>
                      )}
                    </p>
                    <p className="mono mt-1.5 flex flex-wrap gap-1 pl-4">
                      {only.slice(0, 10).map((m) => (
                        <button
                          key={m.motif}
                          type="button"
                          onClick={() => select(m.motif)}
                          {...point(m.motif)}
                          className="rounded border border-hairline px-1.5 py-0.5 text-[11px] text-slate-700 hover:border-primary-700"
                        >
                          {m.motif} <span className="text-slate-400">{m.total}</span>
                        </button>
                      ))}
                      {only.length > 10 && <span className="self-center px-1 text-[11px] text-slate-500">+{only.length - 10}</span>}
                    </p>
                  </li>
                );
              })}
            </ul>

            {shared.length > 0 && (
              <>
                <h3 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.motif.shared')}</h3>
                <ul className="mt-1 divide-y divide-hairline">
                  {shared.slice(0, 10).map((m) => (
                    <li key={m.motif}>
                      <button type="button" onClick={() => select(m.motif)} {...point(m.motif)} className="group flex w-full items-center gap-2 py-1.5 text-left text-xs">
                        <span className="mono min-w-0 flex-1 truncate text-slate-900 group-hover:text-primary-700">{m.motif}</span>
                        <span className="flex shrink-0 gap-0.5">
                          {clusters.map((c) => (m.byCluster.has(c) ? <i key={c} className="h-2 w-2 rounded-full" style={{ background: colourOf(c) }} title={c} /> : null))}
                        </span>
                        <span className="mono w-6 shrink-0 text-right text-slate-600">{m.total}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-5 border-t border-hairline pt-3 text-[11px] leading-relaxed text-slate-500">{t('viz.motif.side.body')}</p>
          </>
        )}
      </Side>
    </div>
  );
}
