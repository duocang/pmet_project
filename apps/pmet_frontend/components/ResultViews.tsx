'use client';

import { useMemo, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import { PairDetail } from './PairSide';

const logP = (p: number) => -Math.log10(Math.max(p, 1e-300));
const pairName = (r: MotifResult) => [r.motif1, r.motif2].sort().join(' × ');

interface ViewProps {
  /** Significant pairs of the clusters on show. */
  rows: MotifResult[];
  clusters: string[];
  colourOf: (cluster: string) => string;
}

/** A box beside a view: what was clicked, or a hint. */
function Side({ children }: { children: React.ReactNode }) {
  return <aside className="min-w-0 rounded-lg border border-hairline bg-surface p-4 text-sm lg:sticky lg:top-20">{children}</aside>;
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
  const { pairs, shares, low, high } = useMemo(() => {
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
      pairs: picked.slice(0, DOT_ROWS * 2),
      shares,
      low: Math.min(...rows.map((r) => logP(r.p_adj_bonf))),
      high: Math.max(...rows.map((r) => logP(r.p_adj_bonf))),
    };
  }, [rows, clusters]);
  const least = Math.min(...shares);
  const most = Math.max(...shares);
  // Sized between the smallest and largest share on show, so that differences can be seen.
  const radius = (share: number) => 3.5 + 7.5 * (most > least ? (share - least) / (most - least) : 1);
  const strength = (p: number) => 0.25 + (0.75 * (logP(p) - low)) / (high - low || 1);

  const ROW = 22;
  const COL = 124;
  const LEFT = 190;
  const TOP = 34;
  const width = LEFT + clusters.length * COL;
  const sizes = most > least ? [least, (least + most) / 2, most] : [most];
  const pct = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <div className="overflow-x-auto">
          <svg width={width + 8} height={TOP + pairs.length * ROW + 8} className="font-mono text-[11px]" onPointerLeave={() => setHover(null)}>
            {clusters.map((c, j) => (
              <g key={c}>
                <rect x={LEFT + j * COL + 4} y={TOP - 6} width={COL - 8} height={pairs.length * ROW + 10} rx="6" className={j % 2 ? 'fill-transparent' : 'fill-slate-100'} opacity="0.6" />
                <text x={LEFT + j * COL + COL / 2} y={TOP - 14} textAnchor="middle" className="fill-slate-900 font-sans text-[12px] font-semibold">
                  {c.length > 17 ? `${c.slice(0, 16)}…` : c}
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
      <Side>
        {open ? (
          <PairDetail pair={open} rows={rows} colourOf={colourOf} onOpen={setOpen} onBack={() => setOpen(null)} backLabel={t('viz.side.close')} />
        ) : (
          <>
            <h3 className="font-semibold text-slate-900">{t('viz.dot.side.title')}</h3>
            <dl className="mt-4 space-y-5 text-xs text-slate-600">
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
const NET_W = 800;
const NET_H = 600;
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
function layout(rows: MotifResult[]) {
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
  const scale = Math.min((NET_W - 120) / (maxX - minX || 1), (NET_H - 90) / (maxY - minY || 1), 2.2);
  nodes.forEach((n) => {
    n.x = NET_W / 2 + (n.x - (minX + maxX) / 2) * scale;
    n.y = NET_H / 2 + 10 + (n.y - (minY + maxY) / 2) * scale;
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
  const { nodes, edges } = useMemo(() => layout(rows), [rows]);
  const top = Math.max(1, ...rows.map((r) => logP(r.p_adj_bonf)));
  const focus = hover ?? open;
  const partners = useMemo(() => {
    const set = new Set<string>();
    if (focus) for (const r of rows) if (r.motif1 === focus || r.motif2 === focus) set.add(r.motif1 === focus ? r.motif2 : r.motif1);
    return set;
  }, [rows, focus]);
  const lit = (id: string) => !focus || id === focus || partners.has(id);
  const labelled = new Set(nodes.slice(0, LABELLED).map((n) => n.id));
  const mine = open ? rows.filter((r) => r.motif1 === open || r.motif2 === open).sort((a, b) => a.p_adj_bonf - b.p_adj_bonf) : [];
  const select = (id: string | null) => {
    setPair(null);
    setOpen(id);
  };
  const most = Math.max(1, ...nodes.map((n) => n.d));

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <svg
          viewBox={`0 0 ${NET_W} ${NET_H}`}
          className="h-auto w-full max-w-[60rem] rounded-xl border border-hairline bg-surface font-mono"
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
      <Side>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open ?? t('viz.side.close')} />
        ) : open ? (
          <>
            <button type="button" onClick={() => select(null)} className="text-sm text-slate-600 hover:text-slate-900">
              ← {t('viz.net.all')}
            </button>
            <h3 className="mono mt-3 text-xl font-semibold text-slate-900">{open}</h3>
            <p className="mt-1 text-xs text-slate-600">{t('viz.net.in').replace('{n}', String(mine.length))}</p>
            <ClusterBar counts={nodes.find((n) => n.id === open)?.byCluster} clusters={clusters} colourOf={colourOf} />
            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.net.partners')}</h4>
            <ul className="mt-2 divide-y divide-hairline">
              {mine.map((r) => {
                const other = r.motif1 === open ? r.motif2 : r.motif1;
                return (
                  <li key={`${r.cluster}${r.motif_pair}`}>
                    <button
                      type="button"
                      onClick={() => setPair(r)}
                      onPointerEnter={() => setHover(other)}
                      onPointerLeave={() => setHover(null)}
                      className="group grid w-full grid-cols-[minmax(0,1fr)_4.5rem_3.5rem] items-center gap-2 py-1.5 text-left text-xs"
                    >
                      <span className="mono truncate text-slate-900 group-hover:text-primary-700">
                        <i className="mr-2 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(r.cluster) }} />
                        {other}
                      </span>
                      <i className="h-1.5 rounded-full" style={{ width: `${(100 * logP(r.p_adj_bonf)) / top}%`, background: colourOf(r.cluster) }} />
                      <span className="mono text-right text-slate-600">{r.p_adj_bonf.toExponential(1)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <>
            <h3 className="font-semibold text-slate-900">{t('viz.net.side.title')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('viz.net.side.body')}</p>
            <ul className="mt-4 space-y-2">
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
                    <span className="flex h-2.5 overflow-hidden rounded-sm" style={{ width: `${(100 * n.d) / most}%` }}>
                      {clusters.map((c) =>
                        n.byCluster.get(c) ? <i key={c} style={{ flex: n.byCluster.get(c), background: colourOf(c) }} /> : null,
                      )}
                    </span>
                    <span className="mono text-right text-slate-600">{n.d}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Side>
    </div>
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
  const ranked = useMemo(() => clusters.map((c) => ({ cluster: c, genes: geneRanking(rows, c) })), [rows, clusters]);
  // Genes near the top in more than one cluster are worth a mark.
  const inTops = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const { cluster, genes } of ranked) for (const [g] of genes.slice(0, GENES_PER_CLUSTER)) seen.set(g, [...(seen.get(g) ?? []), cluster]);
    return seen;
  }, [ranked]);
  const shared = [...inTops.entries()].filter(([, cs]) => cs.length > 1);
  const pick = (gene: string, cluster: string) => {
    setPair(null);
    setCopied(false);
    setOpen(open?.gene === gene && open.cluster === cluster ? null : { gene, cluster });
  };

  const mine = open ? ranked.find((x) => x.cluster === open.cluster)?.genes.find(([g]) => g === open.gene)?.[1] ?? [] : [];
  const motifs = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of mine) for (const m of [r.motif1, r.motif2]) count.set(m, (count.get(m) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [mine]);
  const top = Math.max(1, ...mine.map((r) => logP(r.p_adj_bonf)));
  const elsewhere = open ? ranked.filter((x) => x.cluster !== open.cluster && x.genes.some(([g]) => g === open.gene)) : [];

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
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
      <Side>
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
            <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline text-sm [&>div]:bg-surface [&>div]:px-3 [&>div]:py-2.5">
              <div>
                <dd className="mono text-lg font-semibold text-slate-900">{mine.length}</dd>
                <dt className="text-[11px] text-slate-600">{t('viz.gene.pairs')}</dt>
              </div>
              <div>
                <dd className="mono text-lg font-semibold text-slate-900">{motifs.length}</dd>
                <dt className="text-[11px] text-slate-600">{t('viz.gene.motifs')}</dt>
              </div>
            </dl>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
              <span>
                <i className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: colourOf(open.cluster) }} />
                {open.cluster}
              </span>
              {elsewhere.map(({ cluster, genes }) => (
                <button key={cluster} type="button" onClick={() => pick(open.gene, cluster)} className="hover:text-slate-900">
                  · {t('viz.gene.also').replace('{c}', cluster).replace('{n}', String(genes.find(([g]) => g === open.gene)?.[1].length ?? 0))}
                </button>
              ))}
            </p>
            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.gene.motif_list')}</h4>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {motifs.map(([m, n]) => (
                <span key={m} className="mono rounded-full border border-hairline bg-surface px-2 py-0.5 text-[11px] text-slate-700">
                  {m} <span className="text-slate-400">{n}</span>
                </span>
              ))}
            </div>
            <h4 className="mt-5 text-sm font-semibold text-slate-900">{t('viz.gene.pair_list')}</h4>
            <ul className="mt-2 divide-y divide-hairline">
              {[...mine]
                .sort((a, b) => a.p_adj_bonf - b.p_adj_bonf)
                .map((r) => (
                  <li key={r.motif_pair}>
                    <button
                      type="button"
                      onClick={() => setPair(r)}
                      className="group grid w-full grid-cols-[minmax(0,1fr)_4rem_3.25rem] items-center gap-2 py-1.5 text-left text-xs"
                    >
                      <span className="mono truncate text-slate-900 group-hover:text-primary-700">{r.motif1} × {r.motif2}</span>
                      <i className="h-1.5 rounded-full" style={{ width: `${(100 * logP(r.p_adj_bonf)) / top}%`, background: colourOf(r.cluster) }} />
                      <span className="mono text-right text-slate-600">{r.p_adj_bonf.toExponential(1)}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        ) : (
          <>
            <h3 className="font-semibold text-slate-900">{t('viz.gene.side.title')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('viz.gene.side.body')}</p>
            <ul className="mt-4 space-y-2 text-xs">
              {ranked.map(({ cluster, genes }) => {
                const best = genes[0];
                return (
                  <li key={cluster} className="flex items-center gap-2">
                    <i className="h-2 w-2 shrink-0 rounded-sm" style={{ background: colourOf(cluster) }} />
                    <span className="min-w-0 flex-1 truncate text-slate-700" title={cluster}>{cluster}</span>
                    {best && (
                      <button type="button" onClick={() => pick(best[0], cluster)} className="mono text-slate-900 hover:text-primary-700">
                        {best[0]} <span className="text-slate-500">{best[1].length}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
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
          </>
        )}
      </Side>
    </div>
  );
}
