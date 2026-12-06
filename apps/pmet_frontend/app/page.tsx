'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import PairHeatmap, { Cell, cellIndex, heatmapSize } from '@/components/PairHeatmap';
import PairPanel from '@/components/PairPanel';
import PromoterMap, { PairGene } from '@/components/PromoterMap';
import example from '@/lib/homeExample.json';
import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';

// A made-up illustration: the motifs show three groups of pairs, and the genes and their sites
// are invented so that the strongest pairs fill the figure. Every promoter is drawn at full length.
// Each pair: row, column, p-value, and the genes with both motifs.
const PAIRS = (example.pairs as [number, number, number, PairGene[]][]).map(([row, col, p, genes]) => ({ row, col, p, genes }));
type Pair = (typeof PAIRS)[number];
const pairAt = ({ row, col }: Cell) => PAIRS[cellIndex(row, col)];

// -log10(p) where each colour after the first one starts.
const LEVELS = [1, 2, 3];
const FILLS = PAIRS.map(({ p }) => `var(--cell-${LEVELS.filter((level) => -Math.log10(p) >= level).length})`);

// The heatmap may be drawn up to this many times its own size.
const MAX_SCALE = 2.5;
const BOX = heatmapSize(example.motifs);

const TOUR = PAIRS.filter((pair) => pair.p < 0.01).sort((a, b) => a.p - b.p);

const ENTRIES = [
  { mode: 'promoters_pre', label: 'GENE LIST' },
  { mode: 'promoters', label: 'CUSTOM GENOME' },
  { mode: 'intervals', label: 'PEAK REGIONS' },
];

export default function HomePage() {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Pair>(TOUR[0]);
  const [hovered, setHovered] = useState<Pair | null>(null);
  const [touring, setTouring] = useState(true);
  const [panelOpen, setPanelOpen] = useState(false);
  const [inView, setInView] = useState(true);
  const heat = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const shown = hovered ?? selected;
  const a = example.motifs[shown.col];
  const b = example.motifs[shown.row];

  // The tour stops while the heatmap is scrolled out of view.
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    if (heat.current) observer.observe(heat.current);
    return () => observer.disconnect();
  }, []);

  // Walk through the strongest pairs until the visitor picks one.
  useEffect(() => {
    if (!touring || hovered || !inView || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(
      () => setSelected((now) => TOUR[(TOUR.indexOf(now) + 1) % TOUR.length]),
      3000,
    );
    return () => clearInterval(timer);
  }, [touring, hovered, inView]);

  // On a computer all of this fits in the window: the heatmap takes the height that is left.
  return (
    <div className="flex flex-col gap-8 lg:-mt-4 lg:h-[calc(100svh-6rem)] lg:min-h-[480px] lg:gap-4">
      {/* On small screens the headline comes first. */}
      <section className="card max-lg:order-1 lg:shrink-0 lg:py-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-xs text-slate-600">
          <p>
            <span className="mono mr-2 text-sm font-medium text-slate-900">{a} × {b}</span>
            {t('home.map.count').replace('{n}', String(shown.genes.length)).replace('{total}', String(example.clusterGenes))}
          </p>
          <p className="mono flex gap-5">
            <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--motif-a)]" />{a}</span>
            <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--motif-b)]" />{b}</span>
          </p>
        </div>
        <PromoterMap a={a} b={b} p={shown.p} genes={shown.genes} />
      </section>

      <section className="grid gap-6 flat:grid-cols-2 flat:grid-rows-[minmax(0,1fr)] lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-10">
        <div className="self-center">
          <h1 className="whitespace-pre-line text-[clamp(1.75rem,min(7svh,8.2vw),3.375rem)] font-bold flat:text-[1.75rem] leading-[1.15] tracking-tight">
            {t('home.title')}
          </h1>
          <p className="mt-4 max-w-md text-lg leading-relaxed flat:mt-2 flat:text-sm text-slate-600">{t('home.subtitle')}</p>
          <div className="mt-6 flex flex-wrap items-center gap-6 flat:mt-4 flat:gap-4">
            <Link href="/submit?mode=promoters_pre" className="btn-primary px-6 py-3 text-base flat:py-2 flat:text-sm">{t('home.start')}</Link>
            <Link href="/tasks" className="text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900">
              {t('home.open')}
            </Link>
          </div>
        </div>

        <div ref={heat} className="relative aspect-square lg:aspect-auto flat:aspect-auto">
          {/* As large as the height allows, and no wider than the drawing, so the legend can sit at its right edge. */}
          <div className="relative h-full" style={{ aspectRatio: `${BOX.width} / ${BOX.height}`, maxWidth: `min(100%, ${BOX.width * MAX_SCALE}px)` }}>
            <PairHeatmap
              motifs={example.motifs}
              fills={FILLS}
              active={shown}
              onHover={(cell) => setHovered(cell && pairAt(cell))}
              onSelect={(cell) => {
                setTouring(false);
                setPanelOpen(true);
                setSelected(pairAt(cell));
              }}
              className="absolute inset-0 h-full"
              align="left"
              maxScale={MAX_SCALE}
            />
            <PairPanel
              pair={
                panelOpen
                  ? {
                      title: `${example.motifs[selected.col]} × ${example.motifs[selected.row]}`,
                      entries: [{ label: example.cluster, colour: 'var(--motif-b)', p: selected.p, genes: selected.genes.map(([gene]) => gene) }],
                    }
                  : null
              }
              pLabel={t('viz.data.col.pvalue')}
              onClose={closePanel}
            />
            {/* In the empty half of the triangle. */}
            <div
              className="mono pointer-events-none absolute top-0 w-32 text-[11px] leading-snug text-slate-600 sm:w-52 flat:!w-28"
              // Its right edge on the triangle's: the drawing ends a few units past the last column.
              style={{ right: `${(800 / BOX.width).toFixed(2)}%` }}
            >
              <p className="mb-1.5">-log10(p)</p>
              <div className="grid grid-cols-4 gap-px">
                {['0', ...LEVELS.map(String)].map((from, i) => (
                  <span key={from}>
                    <i className="mb-1 block h-2" style={{ background: `var(--cell-${i})` }} />
                    {i === LEVELS.length ? `≥${from}` : `${from}–${LEVELS[i]}`}
                  </span>
                ))}
              </div>
              <p className="mt-3 hidden font-sans sm:block flat:!hidden">{t('home.example')}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-x-8 gap-y-6 border-t border-hairline pt-8 max-lg:order-2 md:grid-cols-3 lg:shrink-0 lg:pt-4">
        {ENTRIES.map(({ mode, label }, i) => (
          <Link key={mode} href={`/submit?mode=${mode}`} className="group">
            <p className="mono mb-1 text-xs text-primary-700">0{i + 1} / {label}</p>
            <h2 className="text-base font-semibold group-hover:text-primary-700">
              {t(`submit.mode.${mode}` as TranslationKey)}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-600 lg:line-clamp-2 lg:leading-snug">{t(`submit.mode.${mode}.subtitle` as TranslationKey)}</p>
          </Link>
        ))}
      </section>
    </div>
  );
}
