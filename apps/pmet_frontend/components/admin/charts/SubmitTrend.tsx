'use client';

import type { AdminTrendPoint } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import { COLOUR, H, Legend, PAD, YAxis, ticks, useWidth, yOf } from './frame';

interface Props {
  trend: AdminTrendPoint[];
}

/**
 * Each day: completed, failed and cancelled stacked, and a line for all that was submitted
 * (those plus any still pending or running), so a busy day stands out.
 */
export function SubmitTrend({ trend }: Props) {
  const { t } = useTranslation();
  const [box, W] = useWidth();
  const parts = [
    { key: 'completed', label: t('admin.stats.trend.legend.completed'), colour: COLOUR.completed },
    { key: 'failed', label: t('admin.stats.trend.legend.failed'), colour: COLOUR.failed },
    { key: 'cancelled', label: t('admin.stats.trend.legend.cancelled'), colour: COLOUR.cancelled },
  ] as const;
  const levels = ticks(Math.max(1, ...trend.map((p) => Math.max(p.submitted, p.completed + p.failed + p.cancelled))));
  const y = yOf(levels[levels.length - 1]);
  const slot = (W - PAD.l - PAD.r) / Math.max(1, trend.length);
  const x = (i: number) => PAD.l + slot * (i + 0.5);
  const bar = Math.max(2, Math.min(28, slot * 0.7));
  // A date under every few bars, so they never run together.
  const every = Math.ceil(trend.length / Math.max(2, Math.floor(W / 60)));

  return (
    <div ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full font-mono" role="img" aria-label={t('admin.stats.trend.legend.submitted')}>
        <YAxis levels={levels} width={W} />
        {trend.map((p, i) => {
          let base = 0;
          return (
            <g key={p.date}>
              <title>{`${p.date}: ${p.submitted}`}</title>
              {parts.map((part) => {
                const n = p[part.key];
                const top = base + n;
                const rect = n > 0 && <rect key={part.key} x={x(i) - bar / 2} y={y(top)} width={bar} height={y(base) - y(top)} fill={part.colour} />;
                base = top;
                return rect;
              })}
              {i % every === 0 && (
                <text x={x(i)} y={H - PAD.b + 14} textAnchor="middle" className="fill-slate-500 text-[10px]">
                  {p.date.slice(5)}
                </text>
              )}
            </g>
          );
        })}
        <polyline points={trend.map((p, i) => `${x(i)},${y(p.submitted)}`).join(' ')} fill="none" stroke={COLOUR.submitted} strokeWidth="2" />
        {trend.map((p, i) => (
          <circle key={p.date} cx={x(i)} cy={y(p.submitted)} r="2.5" fill={COLOUR.submitted} />
        ))}
      </svg>
      <Legend items={[...parts, { label: t('admin.stats.trend.legend.submitted'), colour: COLOUR.submitted, line: true }]} />
    </div>
  );
}
