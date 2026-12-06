// What PMET looks for, drawn small: the promoters of a few genes, and in them the same two motifs
// again and again (A in front of B or behind it, near or far). Below, one gene with the pair linked.
// Each line: the centres of motif A and of motif B, from 0 (far upstream) to 1 (the TSS).
const GENES = [
  [0.22, 0.58],
  [0.7, 0.4],
  [0.12, 0.3],
];
const PAIR = [0.3, 0.72];
const LEFT = 8;
const TSS = 100;
const at = (f: number) => LEFT + f * (TSS - LEFT);

/** A page that has nothing to show yet: a centred title with the first step below it. */
export default function StartView({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[68vh] max-w-2xl flex-col justify-center text-center">
      <svg viewBox="0 0 120 80" className="start-mark mx-auto mb-6 h-24 w-36" aria-hidden="true">
        {GENES.map(([a, b], i) => {
          const y = 8 + i * 13;
          return (
            <g key={i} style={{ animationDelay: `${i * 120}ms` }}>
              <line x1={LEFT} x2={TSS} y1={y} y2={y} className="stroke-slate-300" strokeWidth="1" strokeDasharray="2 2" />
              <rect x={at(a) - 6} y={y - 3} width="12" height="6" rx="1" fill="var(--motif-a)" opacity="0.75" />
              <rect x={at(b) - 6} y={y - 3} width="12" height="6" rx="1" fill="var(--motif-b)" opacity="0.75" />
            </g>
          );
        })}
        <g style={{ animationDelay: '360ms' }}>
          <line x1={LEFT} x2={TSS} y1="66" y2="66" stroke="var(--track)" strokeWidth="2.5" strokeLinecap="round" />
          <path d={`M${TSS} 66v-12h10`} fill="none" className="stroke-slate-900" strokeWidth="1.6" />
          <path d={`M${TSS + 10} 51l4 3l-4 3z`} className="fill-slate-900" />
          <path
            d={`M${at(PAIR[0])} 60Q${(at(PAIR[0]) + at(PAIR[1])) / 2} 40 ${at(PAIR[1])} 60`}
            fill="none"
            stroke="var(--motif-b)"
            strokeWidth="1.6"
            className="start-mark-arc"
            pathLength={1}
          />
          <rect x={at(PAIR[0]) - 9} y="61" width="18" height="10" rx="1.5" fill="var(--motif-a)" />
          <rect x={at(PAIR[1]) - 9} y="61" width="18" height="10" rx="1.5" fill="var(--motif-b)" />
        </g>
      </svg>
      <h1 className="page-title">{title}</h1>
      <p className="mb-9 mt-3 text-slate-600">{intro}</p>
      {children}
    </div>
  );
}
