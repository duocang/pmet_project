'use client';

import { useTranslation } from '@/lib/i18n';

/** Gene ID, then the centre of motif A and of motif B, in bp relative to the TSS. */
export type PairGene = [gene: string, a: number, b: number];

const LEFT = 145;
const TSS = 960;
const x = (bp: number) => TSS + (bp * (TSS - LEFT)) / 1000;

const LABEL = 60; // width of a labelled motif block
const ROW = 20;
const MAX_GENES = 4;
const MAIN_Y = MAX_GENES * ROW + 46;

/** Where two motifs sit in the 1 kb promoters of the genes that have both. */
export default function PromoterMap({ a, b, p, genes }: { a: string; b: string; p: number; genes: PairGene[] }) {
  const { t } = useTranslation();
  const [main, ...others] = genes;

  // The two labelled blocks are wider than the sites: keep them side by side.
  let xa = main ? x(main[1]) : 0;
  let xb = main ? x(main[2]) : 0;
  const push = (LABEL + 4 - Math.abs(xb - xa)) / 2;
  if (push > 0) {
    const side = xa < xb ? 1 : -1;
    xa -= side * push;
    xb += side * push;
  }
  const middle = (xa + xb) / 2;

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 1120 ${MAIN_Y + 34}`}
        className="block w-full min-w-[680px] font-mono text-[11px]"
        role="img"
        aria-label={`${a} × ${b}, ${genes.map((g) => g[0]).join(', ')}`}
      >
        {others.map(([gene, pa, pb], i) => {
          const y = 14 + i * ROW;
          return (
            <g key={`${a}${b}${gene}`} className="fade-in">
              <text x="16" y={y + 4} className="fill-slate-500">{gene}</text>
              <line x1={LEFT} x2={TSS} y1={y} y2={y} className="stroke-slate-300" strokeDasharray="3 3" />
              <rect x={x(pa) - 10} y={y - 4} width="20" height="8" rx="1.5" fill="var(--motif-a)" opacity="0.55" />
              <rect x={x(pb) - 10} y={y - 4} width="20" height="8" rx="1.5" fill="var(--motif-b)" opacity="0.55" />
            </g>
          );
        })}

        <line x1={LEFT} x2={TSS} y1={MAIN_Y} y2={MAIN_Y} stroke="var(--track)" strokeWidth="3" />
        <path d={`M${TSS} ${MAIN_Y}v-31h48`} fill="none" className="stroke-slate-900" strokeWidth="2" />
        <path d={`M${TSS + 48} ${MAIN_Y - 36}l10 5l-10 5z`} className="fill-slate-900" />
        <text x={LEFT} y={MAIN_Y + 26} className="fill-slate-500">-1000 bp</text>
        <text x={x(-500)} y={MAIN_Y + 26} textAnchor="middle" className="fill-slate-500">-500 bp</text>
        <text x={TSS} y={MAIN_Y + 26} textAnchor="middle" className="fill-slate-900 font-semibold">TSS</text>

        {main ? (
          <g key={`${a}${b}`} className="fade-in">
            <text x="16" y={MAIN_Y + 4} className="fill-slate-900 font-semibold">{main[0]}</text>
            <path
              d={`M${xa} ${MAIN_Y - 10}Q${middle} ${MAIN_Y - 62} ${xb} ${MAIN_Y - 10}`}
              fill="none"
              stroke="var(--motif-b)"
              strokeWidth="2"
            />
            <rect x={middle - 48} y={MAIN_Y - 46} width="96" height="18" rx="2" fill="var(--canvas)" stroke="var(--hairline)" />
            <text x={middle} y={MAIN_Y - 33} textAnchor="middle" className="fill-slate-900">p = {p.toExponential(1)}</text>
            {[
              { name: a, at: xa, fill: 'var(--motif-a)', ink: 'var(--on-motif-a)' },
              { name: b, at: xb, fill: 'var(--motif-b)', ink: 'var(--on-motif-b)' },
            ].map((m) => (
              <g key={m.name}>
                <rect x={m.at - LABEL / 2} y={MAIN_Y - 10} width={LABEL} height="20" rx="2" fill={m.fill} />
                <text x={m.at} y={MAIN_Y + 4} textAnchor="middle" fill={m.ink} className="font-semibold">{m.name}</text>
              </g>
            ))}
          </g>
        ) : (
          <text x={x(-500)} y={MAIN_Y - 20} textAnchor="middle" className="fill-slate-500">{t('home.map.none')}</text>
        )}
      </svg>
    </div>
  );
}
