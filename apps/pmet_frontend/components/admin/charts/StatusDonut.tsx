'use client';

import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';
import { COLOUR } from './frame';

interface Props {
  distribution: Record<string, number>;
}

// Stable order so re-renders don't flip the slices. Statuses not in this
// list are appended at the end in their original key order.
const ORDER = ['completed', 'failed', 'cancelled', 'running', 'pending'];

const R = 70;
const WIDTH = 30;

export function StatusDonut({ distribution }: Props) {
  const { t } = useTranslation();
  const keys = [...ORDER.filter((k) => k in distribution), ...Object.keys(distribution).filter((k) => !ORDER.includes(k))];
  const total = keys.reduce((sum, k) => sum + distribution[k], 0);
  const colour = (k: string) => COLOUR[k as keyof typeof COLOUR] ?? COLOUR.other;
  const label = (k: string) => (ORDER.includes(k) ? t(`tasks.status.${k}` as TranslationKey) : k);
  const circumference = 2 * Math.PI * R;
  let start = 0;

  return (
    <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
      <svg viewBox="0 0 180 180" className="h-44 w-44" role="img" aria-label={String(total)}>
        <circle cx="90" cy="90" r={R} fill="none" strokeWidth={WIDTH} className="stroke-slate-100" />
        {total > 0 &&
          keys.map((k) => {
            const share = distribution[k] / total;
            const arc = (
              <circle
                key={k}
                cx="90"
                cy="90"
                r={R}
                fill="none"
                stroke={colour(k)}
                strokeWidth={WIDTH}
                strokeDasharray={`${share * circumference} ${circumference}`}
                strokeDashoffset={-start * circumference}
                transform="rotate(-90 90 90)"
              >
                <title>{`${label(k)}: ${distribution[k]}`}</title>
              </circle>
            );
            start += share;
            return arc;
          })}
        <text x="90" y="98" textAnchor="middle" className="fill-slate-900 font-mono text-[24px] font-semibold">
          {total}
        </text>
      </svg>
      <ul className="space-y-1.5 text-xs">
        {keys.map((k) => (
          <li key={k} className="flex items-center gap-2 text-slate-600">
            <i className="h-2.5 w-2.5 rounded-sm" style={{ background: colour(k) }} />
            <span className="w-20">{label(k)}</span>
            <span className="mono text-slate-900">{distribution[k]}</span>
            <span className="mono w-10 text-right text-slate-500">{total ? Math.round((100 * distribution[k]) / total) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
