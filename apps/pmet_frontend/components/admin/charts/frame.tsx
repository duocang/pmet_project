// The frame the admin bar charts share: a y axis of round counts, gridlines and a legend.
// Drawn as plain SVG in the site's colours, so the dark theme needs nothing extra,
// and at the width of its box, so the labels keep their size.

import { useLayoutEffect, useRef, useState } from 'react';

export const H = 240;
export const PAD = { l: 40, r: 8, t: 8, b: 28 };

/** Round steps from 0 to at least `max`: 1, 2 or 5 times a power of ten. */
export function ticks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => +(i * step).toPrecision(6));
}

/** The width the chart is drawn at: that of its box. */
export function useWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(240, el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [box, width] as const;
}

/** Gridlines and their labels. */
export function YAxis({ levels, label, width: W }: { levels: number[]; label?: string; width: number }) {
  const top = levels[levels.length - 1];
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);
  return (
    <g className="text-[10px]">
      {levels.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="stroke-slate-200" />
          <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" className="fill-slate-500">
            {v}
          </text>
        </g>
      ))}
      {label && (
        <text transform={`translate(10 ${(H - PAD.b + PAD.t) / 2}) rotate(-90)`} textAnchor="middle" className="fill-slate-500">
          {label}
        </text>
      )}
    </g>
  );
}

export const yOf = (top: number) => (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / top);

export function Legend({ items }: { items: { label: string; colour: string; line?: boolean }[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <i className={item.line ? 'h-0.5 w-3' : 'h-2.5 w-2.5 rounded-sm'} style={{ background: item.colour }} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

// Status and mode colours, from the theme's palettes.
export const COLOUR = {
  completed: 'rgb(var(--emerald-600))',
  failed: 'rgb(var(--red-600))',
  cancelled: 'rgb(var(--slate-400))',
  running: 'rgb(var(--sky-500))',
  pending: 'rgb(var(--amber-500))',
  submitted: 'rgb(var(--primary-700))',
  other: 'rgb(var(--slate-300))',
};
