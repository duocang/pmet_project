'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import PairHeatmap, { Cell, cellIndex } from '@/components/PairHeatmap';
import PromoterMap, { PairGene } from '@/components/PromoterMap';
import example from '@/lib/homeExample.json';
import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';

// A real run on TAIR10 promoters, the 24 motifs with the strongest pairs.
// Each pair: row, column, p-value, genes with both motifs, positions in some of them.
const PAIRS = (example.pairs as [number, number, number, number, PairGene[]][]).map(
  ([row, col, p, count, genes]) => ({ row, col, p, count, genes }),
);
type Pair = (typeof PAIRS)[number];
const pairAt = ({ row, col }: Cell) => PAIRS[cellIndex(row, col)];

// -log10(p) where each colour after the first one starts.
const LEVELS = [1, 2, 4];
const FILLS = PAIRS.map(({ p }) => `var(--cell-${LEVELS.filter((level) => -Math.log10(p) >= level).length})`);

const TOUR = PAIRS.filter((pair) => pair.p < 1e-3 && pair.genes.length > 1).sort((a, b) => a.p - b.p);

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
  const shown = hovered ?? selected;
  const a = example.motifs[shown.col];
  const b = example.motifs[shown.row];

  // Walk through the strongest pairs until the visitor picks one.
  useEffect(() => {
    if (!touring || hovered || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(
      () => setSelected((now) => TOUR[(TOUR.indexOf(now) + 1) % TOUR.length]),
      3000,
    );
    return () => clearInterval(timer);
  }, [touring, hovered]);

  return (
    <div className="flex flex-col gap-12">
      {/* On small screens the headline comes first. */}
      <section className="card max-lg:order-1">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-xs text-slate-600">
          <p>
            <span className="mono mr-2 text-sm font-medium text-slate-900">{a} × {b}</span>
            {t('home.map.count').replace('{n}', String(shown.count)).replace('{total}', String(example.clusterGenes))}
          </p>
          <p className="mono flex gap-5">
            <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--motif-a)]" />{a}</span>
            <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--motif-b)]" />{b}</span>
          </p>
        </div>
        <PromoterMap a={a} b={b} p={shown.p} genes={shown.genes} />
      </section>

      <section className="grid items-center gap-10 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <h1 className="whitespace-pre-line text-[40px] font-bold leading-[1.15] tracking-tight sm:text-[54px]">
            {t('home.title')}
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-slate-600">{t('home.subtitle')}</p>
          <div className="mt-8 flex flex-wrap items-center gap-6">
            <Link href="/submit?mode=promoters_pre" className="btn-primary px-6 py-3 text-base">{t('home.start')}</Link>
            <Link href="/visualize" className="text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900">
              {t('home.open')}
            </Link>
          </div>
          <div className="mono mt-8 max-w-sm border-t border-hairline pt-6 text-xs text-slate-600">
            <p className="mb-2">-log10(p)</p>
            <div className="grid grid-cols-4 gap-px">
              {['0', ...LEVELS.map(String)].map((from, i) => (
                <span key={from}>
                  <i className="mb-1 block h-2" style={{ background: `var(--cell-${i})` }} />
                  {i === LEVELS.length ? `≥ ${from}` : `${from} – ${LEVELS[i]}`}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7">
          <PairHeatmap
            motifs={example.motifs}
            fills={FILLS}
            active={shown}
            onHover={(cell) => setHovered(cell && pairAt(cell))}
            onSelect={(cell) => {
              setTouring(false);
              setSelected(pairAt(cell));
            }}
          />
          <p className="mt-2 text-xs text-slate-600">{t('home.example').replace('{n}', String(example.clusterGenes))}</p>
        </div>
      </section>

      <section className="grid gap-x-8 gap-y-6 border-t max-lg:order-2 border-hairline pt-8 md:grid-cols-3">
        {ENTRIES.map(({ mode, label }, i) => (
          <Link key={mode} href={`/submit?mode=${mode}`} className="group">
            <p className="mono mb-1.5 text-xs text-primary-700">0{i + 1} / {label}</p>
            <h2 className="mb-1 text-lg font-semibold group-hover:text-primary-700">
              {t(`submit.mode.${mode}` as TranslationKey)}
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">{t(`submit.mode.${mode}.subtitle` as TranslationKey)}</p>
          </Link>
        ))}
      </section>
    </div>
  );
}
