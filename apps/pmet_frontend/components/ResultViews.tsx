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
const NET_W = 760;
const NET_H = 560;

/** Motifs as nodes and significant pairs as edges, laid out by a small force simulation. */
function layout(rows: MotifResult[]) {
  const degree = new Map<string, number>();
  for (const r of rows) for (const m of [r.motif1, r.motif2]) degree.set(m, (degree.get(m) ?? 0) + 1);
  const nodes = [...degree.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, NET_NODES)
    .map(([id, d], i, all) => {
      const angle = (i / all.length) * Math.PI * 2;
      return { id, d, x: NET_W / 2 + Math.cos(angle) * 200, y: NET_H / 2 + Math.sin(angle) * 200 };
    });
  const at = new Map(nodes.map((n, i) => [n.id, i]));
  const edges = rows.filter((r) => at.has(r.motif1) && at.has(r.motif2)).map((r) => ({ a: at.get(r.motif1)!, b: at.get(r.motif2)!, r }));
  for (let step = 0; step < 300; step++) {
    const force = nodes.map(() => [0, 0]);
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i].x - nodes[j].x;
        const dy = nodes[i].y - nodes[j].y;
        const d2 = dx * dx + dy * dy + 0.01;
        const d = Math.sqrt(d2);
        const push = 2400 / d2;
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
      const pull = (d - 90) * 0.02;
      force[a][0] += (dx / d) * pull;
      force[a][1] += (dy / d) * pull;
      force[b][0] -= (dx / d) * pull;
      force[b][1] -= (dy / d) * pull;
    }
    nodes.forEach((n, i) => {
      force[i][0] += (NET_W / 2 - n.x) * 0.004;
      force[i][1] += (NET_H / 2 - n.y) * 0.004;
      n.x = Math.max(40, Math.min(NET_W - 40, n.x + Math.max(-8, Math.min(8, force[i][0]))));
      n.y = Math.max(30, Math.min(NET_H - 24, n.y + Math.max(-8, Math.min(8, force[i][1]))));
    });
  }
  return { nodes, edges };
}

export function MotifNetwork({ rows, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const [pair, setPair] = useState<MotifResult | null>(null);
  const { nodes, edges } = useMemo(() => layout(rows), [rows]);
  const top = Math.max(1, ...rows.map((r) => logP(r.p_adj_bonf)));
  const near = (id: string) => !open || id === open || rows.some((r) => (r.motif1 === open && r.motif2 === id) || (r.motif2 === open && r.motif1 === id));
  const mine = open ? rows.filter((r) => r.motif1 === open || r.motif2 === open).sort((a, b) => a.p_adj_bonf - b.p_adj_bonf) : [];

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <p className="mb-3 text-xs text-slate-600">{t('viz.net.note')}</p>
        <svg viewBox={`0 0 ${NET_W} ${NET_H}`} className="h-auto w-full max-w-[56rem] rounded-lg border border-hairline bg-surface font-mono" role="img" aria-label={t('viz.tabs.network')}>
          {edges.map(({ a, b, r }) => {
            const on = !open || r.motif1 === open || r.motif2 === open;
            return (
              <line
                key={`${r.cluster}${r.motif_pair}`}
                x1={nodes[a].x}
                y1={nodes[a].y}
                x2={nodes[b].x}
                y2={nodes[b].y}
                stroke={colourOf(r.cluster)}
                strokeWidth={0.8 + (logP(r.p_adj_bonf) / top) * 4}
                strokeOpacity={on ? 0.7 : 0.07}
              >
                <title>{`${r.motif1} × ${r.motif2} · ${r.cluster} · p.adj ${r.p_adj_bonf.toExponential(1)}`}</title>
              </line>
            );
          })}
          {nodes.map((n) => {
            const radius = 4 + Math.sqrt(n.d) * 3;
            const big = n.d >= 6;
            return (
              <g key={n.id} className="cursor-pointer" opacity={near(n.id) ? 1 : 0.2} onClick={() => {
                  setPair(null);
                  setOpen(open === n.id ? null : n.id);
                }}>
                <circle cx={n.x} cy={n.y} r={radius} className={n.id === open ? 'fill-slate-900 stroke-slate-900' : 'fill-surface stroke-slate-900'} strokeWidth="1.3" />
                <text x={n.x} y={n.y - radius - 4} textAnchor="middle" fontSize={big ? 12 : 10} fontWeight={big ? 700 : 400} className="fill-slate-900">
                  {n.id}
                </text>
                <title>{`${n.id} · ${n.d}`}</title>
              </g>
            );
          })}
        </svg>
      </div>
      <Side>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open ?? t('viz.side.close')} />
        ) : open ? (
          <>
            <h3 className="mono text-base font-semibold text-slate-900">{open}</h3>
            <p className="mt-1 text-xs text-slate-600">{t('viz.net.in').replace('{n}', String(mine.length))}</p>
            <PairList rows={mine} colourOf={colourOf} label={(r) => (r.motif1 === open ? r.motif2 : r.motif1)} onOpen={setPair} />
          </>
        ) : (
          <>
            <h3 className="font-semibold text-slate-900">{t('viz.net.side.title')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('viz.net.side.body')}</p>
            <ul className="mt-3 divide-y divide-hairline">
              {nodes.slice(0, 8).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => setOpen(n.id)} className="flex w-full justify-between gap-3 py-1.5 text-left hover:text-primary-700">
                    <span className="mono">{n.id}</span>
                    <span className="mono text-slate-600">{t('viz.heat.pairs').replace('{n}', String(n.d))}</span>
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

export function GeneRanking({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<{ gene: string; cluster: string } | null>(null);
  const [pair, setPair] = useState<MotifResult | null>(null);
  const ranked = useMemo(() => clusters.map((c) => ({ cluster: c, genes: geneRanking(rows, c) })), [rows, clusters]);
  const mine = open ? ranked.find((x) => x.cluster === open.cluster)?.genes.find(([g]) => g === open.gene)?.[1] ?? [] : [];

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <p className="mb-4 text-xs text-slate-600">{t('viz.gene.note').replace('{n}', String(GENES_PER_CLUSTER))}</p>
        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          {ranked.map(({ cluster, genes }) => {
            const most = genes[0]?.[1].length ?? 1;
            return (
              <section key={cluster} className="min-w-0">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <i className="h-2.5 w-2.5 rounded-sm" style={{ background: colourOf(cluster) }} />
                  <span className="truncate" title={cluster}>{cluster}</span>
                  <span className="text-xs font-normal text-slate-500">{t('viz.gene.count').replace('{n}', String(genes.length))}</span>
                </h3>
                {genes.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('viz.gene.none')}</p>
                ) : (
                  <ol className="space-y-1">
                    {genes.slice(0, GENES_PER_CLUSTER).map(([gene, pairs]) => {
                      const on = open?.gene === gene && open.cluster === cluster;
                      return (
                        <li key={gene}>
                          <button
                            type="button"
                            onClick={() => {
                              setPair(null);
                              setOpen(on ? null : { gene, cluster });
                            }}
                            className={`group grid w-full grid-cols-[6.5rem_minmax(0,1fr)_2rem] items-center gap-2 text-left text-xs ${on ? 'font-semibold' : ''}`}
                          >
                            <span className={`mono truncate ${on ? 'text-primary-700' : 'text-slate-900 group-hover:text-primary-700'}`}>{gene}</span>
                            <span className="h-3 rounded-sm" style={{ width: `${(100 * pairs.length) / most}%`, background: colourOf(cluster), opacity: open && !on ? 0.35 : 0.85 }} />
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
      </div>
      <Side>
        {pair ? (
          <PairDetail pair={pair} rows={rows} colourOf={colourOf} onOpen={setPair} onBack={() => setPair(null)} backLabel={open?.gene ?? t('viz.side.close')} />
        ) : open ? (
          <>
            <h3 className="mono text-base font-semibold text-slate-900">{open.gene}</h3>
            <p className="mt-1 text-xs text-slate-600">{t('viz.gene.in').replace('{c}', open.cluster).replace('{n}', String(mine.length))}</p>
            <PairList rows={[...mine].sort((a, b) => a.p_adj_bonf - b.p_adj_bonf)} colourOf={colourOf} label={(r) => `${r.motif1} × ${r.motif2}`} onOpen={setPair} />
          </>
        ) : (
          <>
            <h3 className="font-semibold text-slate-900">{t('viz.gene.side.title')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('viz.gene.side.body')}</p>
          </>
        )}
      </Side>
    </div>
  );
}
