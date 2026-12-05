'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, resultsApi } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import type { MotifResult } from '@/lib/pmetFile';
import { useShowOnPhone } from '@/lib/useShowOnPhone';

type Sites = Awaited<ReturnType<typeof resultsApi.sites>>;
type GeneSites = Sites['genes'][number];
type Site = GeneSites['a'][number];

const key = (r: MotifResult) => `${r.cluster}\t${r.motif1}\t${r.motif2}`;
const centre = (s: Site) => (s.start + s.stop) / 2;
/** The distance between the closest hits of the two motifs in one promoter. */
const nearest = (g: GeneSites) => Math.min(Infinity, ...g.a.flatMap((x) => g.b.map((y) => Math.abs(centre(y) - centre(x)))));
/** The closest two hits of a promoter, one of each motif. */
const closest = (g: GeneSites) => {
  let best: [Site, Site] | null = null;
  for (const x of g.a) for (const y of g.b) if (!best || Math.abs(centre(y) - centre(x)) < Math.abs(centre(best[1]) - centre(best[0]))) best = [x, y];
  return best;
};
// Bins of the distance between the closest hits, in bp.
const DISTANCES = [20, 50, 100, 250, Infinity];
const TAIR = /^AT[1-5CM]G\d{5}$/i;
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : 0;
};

interface Props {
  taskId: string;
  /** Significant pairs to choose from. */
  rows: MotifResult[];
  colourOf: (cluster: string) => string;
}

/** Where two motifs sit in each promoter, and the distances between them against the genome. */
export default function SitesView({ taskId, rows, colourOf }: Props) {
  const { t } = useTranslation();
  const sorted = useMemo(() => [...rows].sort((a, b) => a.p_adj_bonf - b.p_adj_bonf), [rows]);
  const clusters = useMemo(() => [...new Set(rows.map((r) => r.cluster))].sort(), [rows]);
  // First a cluster, then one of its pairs; the strongest by default.
  const [cluster, setCluster] = useState('');
  const shown = clusters.includes(cluster) ? cluster : sorted[0]?.cluster ?? '';
  const pairs = sorted.filter((r) => r.cluster === shown);
  const [picked, setPicked] = useState<string>('');
  const pair = pairs.find((r) => key(r) === picked) ?? pairs[0];
  const [data, setData] = useState<Sites | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [gene, setGene] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!pair) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setGene(null);
    resultsApi.sites(taskId, { cluster: pair.cluster, a: pair.motif1, b: pair.motif2 }).then(
      (body) => !cancelled && setData(body),
      (e) => !cancelled && setError(e instanceof ApiError && e.status === 404 ? t('viz.sites.missing') : t('task.result.failed')),
    );
    return () => {
      cancelled = true;
    };
  }, [taskId, pair, t]);

  if (!pair) return <p className="py-16 text-center text-slate-600">{t('viz.empty.filtered')}</p>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-sm text-slate-600">
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Cluster">
          <span className="mr-1">Cluster</span>
          {clusters.map((c) => {
            const on = c === shown;
            const n = sorted.filter((r) => r.cluster === c).length;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setCluster(c);
                  setPicked('');
                }}
                className={`inline-flex items-center gap-2 rounded-full border py-1 pl-2.5 pr-3 transition-colors ${on ? 'font-medium text-slate-900' : 'border-hairline hover:border-slate-400 hover:text-slate-900'}`}
                style={on ? { borderColor: colourOf(c), background: `${colourOf(c)}1a` } : undefined}
              >
                <i className="h-2.5 w-2.5 rounded-full" style={{ background: colourOf(c) }} />
                {c}
                <span className="mono text-xs text-slate-500">{n}</span>
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-3">
          {t('viz.sites.pick')}
          <select className="select-field mono w-auto min-w-[16rem] py-1.5 text-sm" value={key(pair)} onChange={(e) => setPicked(e.target.value)}>
            {pairs.map((r) => (
              <option key={key(r)} value={key(r)}>
                {r.motif1} × {r.motif2} · {r.p_adj_bonf.toExponential(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <p className="rounded-lg border border-hairline bg-surface px-4 py-10 text-center text-sm text-slate-600">{error}</p>
      ) : !data ? (
        <p className="py-16 text-center text-slate-600">{t('task.result.loading')}</p>
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-6">
            <PromoterRows data={data} hover={hover} onHover={setHover} picked={gene} onPick={(g) => setGene(g === gene ? null : g)} />
            <SpacingChart data={data} colour={colourOf(pair.cluster)} />
          </div>
          <SitesSide
            data={data}
            pair={pair}
            colour={colourOf(pair.cluster)}
            gene={data.genes.find((g) => g.gene === gene) ?? null}
            onGene={setGene}
            copied={copied}
            onCopy={() => {
              navigator.clipboard?.writeText(data.genes.map((g) => g.gene).join('\n'));
              setCopied(true);
            }}
          />
        </div>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: React.ReactNode; label: string }) {
  return (
    <div>
      <dd className="mono text-lg font-semibold text-slate-900">{value}</dd>
      <dt className="text-[11px] leading-snug text-slate-600">{label}</dt>
    </div>
  );
}

const Arrow = ({ fill, strand = '+' }: { fill: string; strand?: string }) => (
  <svg width="18" height="10" aria-hidden="true" className="shrink-0">
    <path d={strand === '-' ? 'M17 1h-12l-4 4l4 4h12z' : 'M1 1h12l4 4l-4 4h-12z'} fill={fill} />
  </svg>
);

/** The pair at a glance, or one promoter's hits when a row is picked. */
function SitesSide({
  data,
  pair,
  colour,
  gene,
  onGene,
  copied,
  onCopy,
}: {
  data: Sites;
  pair: MotifResult;
  colour: string;
  gene: GeneSites | null;
  onGene: (gene: string | null) => void;
  copied: boolean;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const near = data.genes.map(nearest).filter(Number.isFinite);
  const bins = DISTANCES.map((top, i) => near.filter((d) => d >= (DISTANCES[i - 1] ?? 0) && d < top).length);
  const most = Math.max(1, ...bins);
  const pairs = data.genes.map(closest).filter((x): x is [Site, Site] => !!x);
  const same = pairs.filter(([x, y]) => x.strand === y.strand).length;
  const mean = (k: 'a' | 'b') => (data.genes.reduce((n, g) => n + g[k].length, 0) / Math.max(1, data.genes.length)).toFixed(1);
  const head = (
    <>
      <h3 className="mono text-base font-semibold text-slate-900">
        {data.a} × {data.b}
      </h3>
      <p className="mt-1 text-xs text-slate-600">
        <i className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ background: colour }} />
        {pair.cluster} · p.adj {pair.p_adj_bonf.toExponential(1)}
      </p>
    </>
  );
  const box = 'min-w-0 scroll-mt-20 rounded-lg border border-hairline bg-surface p-4 text-sm lg:sticky lg:top-20';
  const shown = useShowOnPhone<HTMLElement>(gene);
  const grid = 'mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline [&>div]:bg-surface [&>div]:px-3 [&>div]:py-2.5';

  if (gene) {
    const best = closest(gene);
    // Positions from the gene: the promoter ends at 0.
    const hit = (s: Site, fill: string) => (
      <li key={`${s.start}${fill}`} className={`flex items-center gap-2 py-1 ${best && (s === best[0] || s === best[1]) ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
        <Arrow fill={fill} strand={s.strand} />
        <span className="mono">{s.start - gene.length}</span>
        <span className="mono ml-auto text-slate-500">p {s.p.toExponential(1)}</span>
      </li>
    );
    return (
      <aside ref={shown} className={box}>
        <button type="button" onClick={() => onGene(null)} className="text-sm text-slate-600 hover:text-slate-900">
          ← {data.a} × {data.b}
        </button>
        <h3 className="mono mt-3 text-xl font-semibold text-slate-900">{gene.gene}</h3>
        <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
          {TAIR.test(gene.gene) && (
            <a href={`https://www.arabidopsis.org/locus?name=${gene.gene}`} target="_blank" rel="noreferrer" className="font-medium text-primary-700 hover:underline">
              TAIR ↗
            </a>
          )}
          <span className="text-slate-600">{t('viz.sites.length').replace('{n}', String(gene.length))}</span>
        </p>
        <dl className={grid}>
          <Stat value={best ? Math.round(Math.abs(centre(best[1]) - centre(best[0]))) : '–'} label={t('viz.sites.gene.nearest')} />
          <Stat value={best ? t(best[0].strand === best[1].strand ? 'viz.sites.same' : 'viz.sites.opposite') : '–'} label={t('viz.sites.gene.strand')} />
        </dl>
        {(['a', 'b'] as const).map((k) => (
          <section key={k} className="mt-4">
            <h4 className="flex items-baseline gap-2 text-xs font-semibold text-slate-900">
              <span className="mono">{data[k]}</span>
              <span className="ml-auto font-normal text-slate-500">{t('viz.sites.hits').replace('{n}', String(gene[k].length))}</span>
            </h4>
            <ul className="mt-1 divide-y divide-hairline text-xs">{[...gene[k]].sort((x, y) => x.start - y.start).map((s) => hit(s, k === 'a' ? 'var(--motif-a)' : 'var(--motif-b)'))}</ul>
          </section>
        ))}
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500">{t('viz.sites.gene.note')}</p>
      </aside>
    );
  }

  return (
    <aside ref={shown} className={box}>
      {head}
      <dl className={grid}>
        <Stat value={data.genes.length} label={t('viz.sites.genes')} />
        <Stat value={near.length ? Math.round(median(near)) : '–'} label={t('viz.sites.median')} />
        <Stat value={mean('a')} label={t('viz.sites.per_gene').replace('{m}', data.a)} />
        <Stat value={mean('b')} label={t('viz.sites.per_gene').replace('{m}', data.b)} />
      </dl>

      <h4 className="mt-5 text-xs font-semibold text-slate-900">{t('viz.sites.dist')}</h4>
      <ul className="mt-2 space-y-1 text-xs">
        {bins.map((n, i) => (
          <li key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)_2rem] items-center gap-2">
            <span className="mono text-slate-600">{DISTANCES[i] === Infinity ? `≥ ${DISTANCES[i - 1]}` : `${DISTANCES[i - 1] ?? 0}–${DISTANCES[i]}`} bp</span>
            <span className="h-2 rounded-sm bg-slate-100">
              <i className="block h-2 rounded-sm" style={{ width: `${(100 * n) / most}%`, background: colour }} />
            </span>
            <span className="mono text-right text-slate-700">{n}</span>
          </li>
        ))}
      </ul>

      <h4 className="mt-5 text-xs font-semibold text-slate-900">{t('viz.sites.strand')}</h4>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100">
        <i style={{ flex: same, background: colour }} />
        <i style={{ flex: pairs.length - same, background: colour, opacity: 0.35 }} />
      </div>
      <p className="mt-1.5 flex justify-between text-[11px] text-slate-600">
        <span>
          {t('viz.sites.same')} <span className="mono">{same}</span>
        </span>
        <span>
          {t('viz.sites.opposite')} <span className="mono">{pairs.length - same}</span>
        </span>
      </p>

      <ul className="mt-5 space-y-1.5 border-t border-hairline pt-4 text-xs text-slate-600">
        <li className="flex items-center gap-2">
          <Arrow fill="var(--motif-a)" />
          <span className="mono text-slate-900">{data.a}</span>
        </li>
        <li className="flex items-center gap-2">
          <Arrow fill="var(--motif-b)" />
          <span className="mono text-slate-900">{data.b}</span>
        </li>
        <li className="leading-relaxed">{t('viz.sites.legend')}</li>
      </ul>
      <div className="mt-4 flex items-center justify-between gap-3 text-xs">
        <span className="text-slate-500">{t('viz.sites.click')}</span>
        <button type="button" onClick={onCopy} className="shrink-0 font-medium text-primary-700 hover:underline">
          {copied ? t('viz.sites.copied') : t('viz.sites.copy')}
        </button>
      </div>
    </aside>
  );
}

const ROW = 16;
const LABEL = 92;
const WIDTH = 820;

/**
 * The width to draw at: the design width on a wide screen, scaled to fit as before;
 * on a phone the real width, so the text keeps its size and the drawing narrows instead.
 */
function useDrawWidth() {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(WIDTH);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth < 600 ? Math.max(280, element.clientWidth) : WIDTH));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [frame, width] as const;
}

function PromoterRows({
  data,
  hover,
  onHover,
  picked,
  onPick,
}: {
  data: Sites;
  hover: string | null;
  onHover: (gene: string | null) => void;
  picked: string | null;
  onPick: (gene: string) => void;
}) {
  const { t } = useTranslation();
  const [frame, WIDTH] = useDrawWidth();
  const genes = useMemo(() => [...data.genes].sort((a, b) => nearest(a) - nearest(b)), [data]);
  const longest = Math.max(1, ...genes.map((g) => g.length));
  // Promoters are drawn flush right: their 3' end, next to the gene, lines up.
  const x = (pos: number, length: number) => LABEL + (WIDTH - LABEL - 24) * ((pos + longest - length) / longest);
  const ticks = (WIDTH < 600 ? [0, 500, 1000, 1500, 2000] : [0, 250, 500, 750, 1000, 1500, 2000]).filter((d) => d <= longest);
  const strength = (p: number) => 0.4 + 0.6 * Math.min(1, -Math.log10(p) / 5);
  const mark = (s: Site, length: number, y: number, fill: string) => {
    const a = x(s.start, length);
    const w = Math.max(5, x(s.stop, length) - a);
    const d = s.strand === '-' ? `M${a + w} ${y - 4}h-${w}l-3 4l3 4h${w}z` : `M${a} ${y - 4}h${w}l3 4l-3 4h-${w}z`;
    return <path key={`${s.start}${fill}`} d={d} fill={fill} opacity={strength(s.p)} />;
  };

  return (
    <section className="rounded-lg border border-hairline bg-surface p-3">
      <h3 className="mb-1 px-1 text-sm font-semibold text-slate-900">{t('viz.sites.map')}</h3>
      <p className="mb-2 px-1 text-xs text-slate-600">{t('viz.sites.map.note')}</p>
      {/* Every gene, no scrolling: the drawing scales to the width and grows in height. */}
      <div ref={frame}>
        <svg viewBox={`0 0 ${WIDTH} ${genes.length * ROW + 34}`} className="h-auto w-full font-mono text-[10.5px]" onPointerLeave={() => onHover(null)}>
          {ticks.map((d) => {
            const tx = LABEL + (WIDTH - LABEL - 24) * (1 - d / longest);
            return (
              <g key={d}>
                <line x1={tx} x2={tx} y1="16" y2={genes.length * ROW + 22} className="stroke-hairline" />
                <text x={tx} y="11" textAnchor="middle" className="fill-slate-500">{d ? `-${d}` : '0'}</text>
              </g>
            );
          })}
          {genes.map((g, i) => {
            const y = 26 + i * ROW;
            const on = hover === g.gene || picked === g.gene;
            return (
              <g key={g.gene} onPointerEnter={() => onHover(g.gene)} onClick={() => onPick(g.gene)} className="cursor-pointer">
                <rect x="0" y={y - ROW / 2} width={WIDTH} height={ROW} className={picked === g.gene ? 'fill-primary-100' : on ? 'fill-primary-50' : 'fill-transparent'} />
                <text x={LABEL - 8} y={y + 3.5} textAnchor="end" className={on ? 'fill-slate-900 font-bold' : 'fill-slate-600'}>{g.gene}</text>
                <line x1={x(0, g.length)} x2={x(g.length, g.length)} y1={y} y2={y} className="stroke-slate-300" strokeWidth="1.5" />
                {g.a.map((s) => mark(s, g.length, y, 'var(--motif-a)'))}
                {g.b.map((s) => mark(s, g.length, y, 'var(--motif-b)'))}
                <path d={`M${x(g.length, g.length)} ${y}v-6h7`} fill="none" className="stroke-slate-900" strokeWidth="1.2" />
                <title>{`${g.gene} · ${t('viz.sites.nearest').replace('{n}', String(Math.round(nearest(g))))}`}</title>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

function SpacingChart({ data, colour }: { data: Sites; colour: string }) {
  const { t } = useTranslation();
  const { bin, span, genes, background } = data.spacing;
  const [frame, W] = useDrawWidth();
  const H = 260;
  const left = 46;
  const bottom = 40;
  const top = 14;
  const n = genes.length;
  const bw = (W - left - 16) / n;
  const most = Math.max(1e-6, ...genes, ...background) * 1.15;
  const y = (v: number) => H - bottom - (H - bottom - top) * (v / most);
  const ratio = genes.map((v, i) => (background[i] ? v / background[i] : 0));
  const best = ratio
    .map((r, i) => [r, i] as const)
    .filter(([, i]) => genes[i] * data.spacing.pairs >= 5)
    .sort((a, b) => b[0] - a[0])[0];
  const step = W < 600 ? 500 : 250;
  const ticks = Array.from({ length: (2 * span) / step + 1 }, (_, i) => -span + i * step);

  return (
    <section className="rounded-lg border border-hairline bg-surface p-3">
      <h3 className="mb-1 px-1 text-sm font-semibold text-slate-900">{t('viz.sites.spacing')}</h3>
      <p className="mb-2 px-1 text-xs text-slate-600">
        {t('viz.sites.spacing.note').replace('{g}', String(data.genes.length)).replace('{n}', String(data.spacing.background_genes))}
      </p>
      <div ref={frame}>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full font-mono text-[10.5px]">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={left} x2={W - 16} y1={y(most * f)} y2={y(most * f)} className="stroke-hairline" />
              <text x={left - 6} y={y(most * f) + 3.5} textAnchor="end" className="fill-slate-500">{(most * f * 100).toFixed(1)}%</text>
            </g>
          ))}
          {genes.map((v, i) => (
            <rect key={i} x={left + i * bw + 1} y={y(v)} width={Math.max(1, bw - 2)} height={H - bottom - y(v)} rx="1.5" fill={colour} opacity={ratio[i] >= 1.5 ? 1 : 0.5}>
              <title>{`${-span + i * bin} ~ ${-span + (i + 1) * bin} bp · ${(v * 100).toFixed(1)}% / ${(background[i] * 100).toFixed(1)}%`}</title>
            </rect>
          ))}
          <path d={background.map((v, i) => `${i ? 'L' : 'M'}${left + i * bw + bw / 2} ${y(v)}`).join('')} fill="none" className="stroke-slate-900" strokeWidth="1.6" strokeDasharray="5 4" />
          <line x1={left + n * bw / 2} x2={left + n * bw / 2} y1={top} y2={H - bottom} className="stroke-slate-400" />
          {ticks.map((d) => (
            <text key={d} x={left + ((d + span) / bin) * bw} y={H - bottom + 15} textAnchor="middle" className="fill-slate-500">{d > 0 ? `+${d}` : d}</text>
          ))}
          <text x={left} y={H - 6} className="fill-slate-600">← {t(W < 600 ? 'viz.sites.upstream.short' : 'viz.sites.upstream').replace('{b}', data.b).replace('{a}', data.a)}</text>
          <text x={W - 16} y={H - 6} textAnchor="end" className="fill-slate-600">{t(W < 600 ? 'viz.sites.downstream.short' : 'viz.sites.downstream').replace('{b}', data.b).replace('{a}', data.a)} →</text>
        </svg>
      </div>
      {best && best[0] >= 1.5 && (
        <p className="px-1 text-xs text-slate-600">
          {t('viz.sites.peak')
            .replace('{from}', String(-span + best[1] * bin))
            .replace('{to}', String(-span + (best[1] + 1) * bin))
            .replace('{x}', best[0].toFixed(1))}
        </p>
      )}
    </section>
  );
}
