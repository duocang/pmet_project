'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from '@/lib/i18n';

/** Gene ID, then the centre of motif A and of motif B in bp from the TSS. */
export type PairGene = [gene: string, a: number, b: number];

// Drawn this wide and scaled to fit; a narrower box draws at its own width instead, so that a phone needs no scrolling.
const WIDE = 1120;
const NARROW = 680;

const LABEL = 60; // width of a labelled motif block
const ROW = 18;
const OTHERS = 5; // genes above the large one
const MAIN_Y = OTHERS * ROW + 64;

const moveTo = (px: number) => ({ transform: `translateX(${px}px)` });

/**
 * Where two motifs sit in the promoters of the genes that have both: one line per gene.
 * Nothing is removed when the pair changes, so that everything can glide to its new place.
 */
export default function PromoterMap({ a, b, p, genes }: { a: string; b: string; p: number; genes: PairGene[] }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(WIDE);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth < NARROW ? Math.max(300, el.clientWidth) : WIDE);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // On a phone the gene names are smaller and the track takes what is left; room after the TSS for the arrow.
  const narrow = width !== WIDE;
  const LEFT = narrow ? 64 : 92;
  const TSS = width - (narrow ? 56 : 160);
  const geneText = narrow ? 'text-[9px]' : '';
  const x = (bp: number) => TSS + (bp * (TSS - LEFT)) / 1000;
  const [main = ['', -700, -300] as PairGene, ...others] = genes;
  const empty = genes.length === 0;

  // The two labelled blocks are wider than the sites: keep them side by side, inside the promoter.
  let xa = x(main[1]);
  let xb = x(main[2]);
  const push = Math.max(0, (LABEL + 4 - Math.abs(xb - xa)) / 2) * (xa < xb ? 1 : -1);
  xa -= push;
  xb += push;
  const shift = Math.max(0, LEFT + LABEL / 2 - Math.min(xa, xb)) - Math.max(0, Math.max(xa, xb) - TSS + LABEL / 2);
  xa += shift;
  xb += shift;
  const start = Math.min(xa, xb);

  return (
    <div ref={box}>
      <svg
        viewBox={`0 0 ${width} ${MAIN_Y + 34}`}
        className="block w-full font-mono text-[11px] lg:max-h-[16svh]"
        role="img"
        aria-label={`${a} × ${b}, ${genes.map((g) => g[0]).join(', ')}`}
      >
        {Array.from({ length: OTHERS }, (_, i) => {
          const y = OTHERS * ROW + 6 - i * ROW;
          // A row that is not needed waits behind the large gene.
          const [gene, pa, pb] = others[i] ?? main;
          return (
            <g key={i} className="glide" opacity={others[i] ? 1 : 0}>
              <text key={gene} x={LEFT - 10} y={y + 4} textAnchor="end" className={`text-in fill-slate-500 ${geneText}`}>{gene}</text>
              <line x1={LEFT} x2={TSS} y1={y} y2={y} className="stroke-slate-300" strokeDasharray="3 3" />
              <rect className="glide" style={moveTo(x(pa))} x="-10" y={y - 4} width="20" height="8" rx="1" fill="var(--motif-a)" opacity="0.6" />
              <rect className="glide" style={moveTo(x(pb))} x="-10" y={y - 4} width="20" height="8" rx="1" fill="var(--motif-b)" opacity="0.6" />
            </g>
          );
        })}

        <line x1={LEFT} x2={TSS} y1={MAIN_Y} y2={MAIN_Y} stroke="var(--track)" strokeWidth="3" />
        <path d={`M${TSS} ${MAIN_Y}v-31h48`} fill="none" className="stroke-slate-900" strokeWidth="2" />
        <path d={`M${TSS + 48} ${MAIN_Y - 36}l10 5l-10 5z`} className="fill-slate-900" />
        <text x={LEFT} y={MAIN_Y + 26} className="fill-slate-500">-1000 bp</text>
        {!narrow && <text x={x(-500)} y={MAIN_Y + 26} textAnchor="middle" className="fill-slate-500">-500 bp</text>}
        <text x={TSS} y={MAIN_Y + 26} textAnchor="middle" className="fill-slate-900 font-semibold">TSS</text>

        <g className="glide" opacity={empty ? 0 : 1}>
          <text key={main[0]} x={LEFT - 10} y={MAIN_Y + 4} textAnchor="end" className={`text-in fill-slate-900 font-semibold ${geneText}`}>{main[0]}</text>
          <path
            className="glide"
            d={`M${start} ${MAIN_Y - 10}Q${(xa + xb) / 2} ${MAIN_Y - 62} ${start + Math.abs(xb - xa)} ${MAIN_Y - 10}`}
            fill="none"
            stroke="var(--motif-b)"
            strokeWidth="2"
          />
          <g className="glide" style={moveTo((xa + xb) / 2)}>
            <rect x="-48" y={MAIN_Y - 46} width="96" height="18" rx="2" fill="var(--canvas)" stroke="var(--hairline)" />
            <text y={MAIN_Y - 33} textAnchor="middle" className="fill-slate-900">p = {p.toExponential(1)}</text>
          </g>
          {[
            { id: 'a', name: a, at: xa, fill: 'var(--motif-a)', ink: 'var(--on-motif-a)' },
            { id: 'b', name: b, at: xb, fill: 'var(--motif-b)', ink: 'var(--on-motif-b)' },
          ].map((m) => (
            <g key={m.id} className="glide" style={moveTo(m.at)}>
              <rect x={-LABEL / 2} y={MAIN_Y - 10} width={LABEL} height="20" rx="2" fill={m.fill} />
              <text key={m.name} y={MAIN_Y + 4} textAnchor="middle" fill={m.ink} className="text-in font-semibold">{m.name}</text>
            </g>
          ))}
        </g>
        <text x={x(-500)} y={MAIN_Y - 20} textAnchor="middle" className="glide fill-slate-500" opacity={empty ? 1 : 0}>
          {t('home.map.none')}
        </text>
      </svg>
    </div>
  );
}
