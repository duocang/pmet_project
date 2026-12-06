// Shared pieces of the About page figures: plain SVG in the site's colours, so both themes work.

import { useTranslation } from '@/lib/i18n';

export const INK = 'rgb(var(--primary-700))';
export const SOFT = 'rgb(var(--primary-50))';
export const LINE = 'rgb(var(--slate-300))';
export const A = 'var(--motif-a)';
export const B = 'var(--motif-b)';

/** Chinese or English, by the page's language. */
export function useWords() {
  const { locale } = useTranslation();
  return (zh: string, en: string) => (locale === 'zh' ? zh : en);
}

/** Lines of text, one under the other. */
export function Lines({ x, y, lines, gap = 17, className = 'fill-slate-600 text-[12px]', anchor = 'start' }: {
  x: number;
  y: number;
  lines: string[];
  gap?: number;
  className?: string;
  anchor?: 'start' | 'middle' | 'end';
}) {
  return (
    <text x={x} y={y} className={className} textAnchor={anchor}>
      {lines.map((line, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 0 : gap}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

/** A promoter drawn as a line ending at the TSS arrow, with motif sites on it. */
export function Promoter({ x, y, width, sites, label, faint = false }: {
  x: number;
  y: number;
  width: number;
  /** Fraction along the line and which motif. */
  sites: [number, 'a' | 'b'][];
  label?: string;
  faint?: boolean;
}) {
  return (
    <g opacity={faint ? 0.55 : 1}>
      {label && (
        <text x={x - 8} y={y + 4} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
          {label}
        </text>
      )}
      <line x1={x} x2={x + width} y1={y} y2={y} stroke={LINE} strokeWidth="1.5" />
      <path d={`M${x + width} ${y}v-8h7`} fill="none" stroke={LINE} strokeWidth="1.5" />
      {sites.map(([at, m], i) => (
        <rect key={i} x={x + at * width - 7} y={y - 4} width="14" height="8" rx="2" fill={m === 'a' ? A : B} />
      ))}
    </g>
  );
}

/** A numbered step: a small circle and its text. */
export function Step({ x, y, n, lines }: { x: number; y: number; n: number; lines: string[] }) {
  return (
    <g>
      <circle cx={x + 9} cy={y - 4} r="9" fill={SOFT} stroke={INK} strokeWidth="1" />
      <text x={x + 9} y={y} textAnchor="middle" className="font-mono text-[11px] font-semibold" fill={INK}>
        {n}
      </text>
      <Lines x={x + 28} y={y} lines={lines} className="fill-slate-700 text-[12.5px]" />
    </g>
  );
}

export function Arrow({ d, label, lx, ly }: { d: string; label?: string; lx?: number; ly?: number }) {
  return (
    <g>
      <path d={d} fill="none" stroke={INK} strokeWidth="1.5" markerEnd="url(#about-arrow)" />
      {label && lx !== undefined && ly !== undefined && (
        <text x={lx} y={ly} textAnchor="middle" className="text-[11px]" fill={INK}>
          {label}
        </text>
      )}
    </g>
  );
}

export function ArrowHead() {
  return (
    <defs>
      <marker id="about-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10z" fill={INK} />
      </marker>
    </defs>
  );
}

/** A card: rounded box with a title and a subtitle. */
export function Card({ x, y, w, h, title, sub, tone = 'plain' }: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub?: string;
  tone?: 'plain' | 'soft';
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="8" fill={tone === 'soft' ? SOFT : 'var(--surface)'} stroke={tone === 'soft' ? INK : 'var(--hairline)'} strokeOpacity={tone === 'soft' ? 0.35 : 1} />
      <text x={x + 16} y={y + 26} className="fill-slate-900 text-[14px] font-semibold">
        {title}
      </text>
      {sub && (
        <text x={x + 16} y={y + 44} className="fill-slate-500 text-[11.5px]">
          {sub}
        </text>
      )}
    </g>
  );
}
