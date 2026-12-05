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

const DOT_ROWS = 25;

/** Motif pairs by cluster, as in a single-cell dot plot: size is the share of the cluster's genes, colour the significance. */
export function DotPlot({ rows, clusters, colourOf }: ViewProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<MotifResult | null>(null);
  const { pairs, top, most } = useMemo(() => {
    const byPair = new Map<string, MotifResult[]>();
    for (const r of rows) (byPair.get(pairName(r)) ?? byPair.set(pairName(r), []).get(pairName(r))!).push(r);
    const best = (rs: MotifResult[]) => Math.min(...rs.map((r) => r.p_adj_bonf));
    const pairs = [...byPair.entries()].sort((a, b) => best(a[1]) - best(b[1])).slice(0, DOT_ROWS);
    return {
      pairs,
      top: Math.max(1, ...rows.map((r) => logP(r.p_adj_bonf))),
      most: Math.max(0.01, ...rows.map((r) => r.gene_num / r.cluster_genes)),
    };
  }, [rows]);
  const bottom = Math.min(...rows.map((r) => logP(r.p_adj_bonf)), top);
  const ROW = 26;
  const COL = 120;
  const LEFT = 200;
  const TOP = 44;
  const radius = (share: number) => 3 + 9 * Math.sqrt(share / most);
  const strength = (p: number) => 0.3 + (0.7 * (logP(p) - bottom)) / (top - bottom || 1);

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        <p className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
          <span>{t('viz.dot.note')}</span>
          <span className="inline-flex items-center gap-2">
            {t('viz.dot.size')}
            {[most / 2, most].map((share) => (
              <span key={share} className="inline-flex items-center gap-1">
                <svg width={radius(share) * 2 + 2} height={radius(share) * 2 + 2} aria-hidden="true">
                  <circle cx={radius(share) + 1} cy={radius(share) + 1} r={radius(share)} fill="none" className="stroke-slate-500" />
                </svg>
                <span className="mono">{(share * 100).toFixed(0)}%</span>
              </span>
            ))}
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="mono">-log10(p.adj) {bottom.toFixed(1)}</span>
            <i className="h-2 w-24 rounded-full bg-gradient-to-r from-primary-700/30 to-primary-700" />
            <span className="mono">{top.toFixed(1)}</span>
          </span>
        </p>
        <div className="overflow-x-auto">
          <svg width={LEFT + clusters.length * COL + 10} height={TOP + pairs.length * ROW + 8} className="font-mono text-[11px]">
            {clusters.map((c, j) => (
              <g key={c}>
                <text x={LEFT + j * COL + COL / 2} y={TOP - 18} textAnchor="middle" className="fill-slate-900 font-sans font-semibold">{c.length > 16 ? `${c.slice(0, 15)}…` : c}</text>
                <rect x={LEFT + j * COL + COL / 2 - 18} y={TOP - 12} width="36" height="3" rx="1.5" fill={colourOf(c)} />
              </g>
            ))}
            {pairs.map(([name, rs], i) => {
              const y = TOP + i * ROW + ROW / 2;
              return (
                <g key={name}>
                  <line x1={LEFT} x2={LEFT + clusters.length * COL} y1={y} y2={y} className="stroke-hairline" />
                  <text x={LEFT - 12} y={y + 4} textAnchor="end" className="fill-slate-900">{name}</text>
                  {clusters.map((c, j) => {
                    const r = rs.find((x) => x.cluster === c);
                    const x = LEFT + j * COL + COL / 2;
                    if (!r) return <circle key={c} cx={x} cy={y} r="1.5" className="fill-slate-300" />;
                    const on = open === r;
                    return (
                      <circle
                        key={c}
                        cx={x}
                        cy={y}
                        r={radius(r.gene_num / r.cluster_genes)}
                        fill="rgb(var(--primary-700))"
                        fillOpacity={strength(r.p_adj_bonf)}
                        stroke={on ? 'rgb(var(--slate-900))' : 'none'}
                        strokeWidth="2"
                        className="cursor-pointer"
                        onClick={() => setOpen(on ? null : r)}
                      >
                        <title>{`${name} · ${c} · ${r.gene_num}/${r.cluster_genes} · p.adj ${r.p_adj_bonf.toExponential(1)}`}</title>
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
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('viz.dot.side.body')}</p>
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
