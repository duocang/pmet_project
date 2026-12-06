'use client';

import type { AdminRuntimeStats } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';
import { H, Legend, PAD, YAxis, ticks, useWidth, yOf } from './frame';

interface Props {
  byMode: Record<string, AdminRuntimeStats>;
}

const MODE_COLOR: Record<string, string> = {
  promoters: 'rgb(var(--primary-700))',
  promoters_pre: 'rgb(var(--sky-500))',
  intervals: 'rgb(var(--rose-500))',
};
const BINS = 20;

const fmt = (s: number | null): string => {
  if (s == null) return '–';
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(1)}m`;
  return `${(s / 3600).toFixed(1)}h`;
};

/** How long runs took, one see-through histogram per mode on the same bins. */
export function RuntimeHistogram({ byMode }: Props) {
  const { t } = useTranslation();
  const [box, W] = useWidth();
  const modes = Object.keys(byMode);
  if (modes.length === 0) {
    return <div className="text-sm text-slate-500">{t('admin.stats.empty')}</div>;
  }

  const longest = Math.max(1, ...modes.flatMap((m) => byMode[m].samples));
  const width = longest / BINS;
  const counts = modes.map((m) => {
    const bins = new Array<number>(BINS).fill(0);
    for (const s of byMode[m].samples) bins[Math.min(BINS - 1, Math.floor(s / width))] += 1;
    return bins;
  });
  const levels = ticks(Math.max(1, ...counts.flat()));
  const y = yOf(levels[levels.length - 1]);
  const slot = (W - PAD.l - PAD.r) / BINS;
  const colour = (m: string) => MODE_COLOR[m] ?? 'rgb(var(--slate-700))';

  return (
    <div className="space-y-3">
      <div ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full font-mono" role="img" aria-label={t('admin.stats.runtime.axis.seconds')}>
          <YAxis levels={levels} label={t('admin.stats.runtime.axis.count')} width={W} />
          {modes.map((m, k) =>
            counts[k].map(
              (n, i) =>
                n > 0 && (
                  <rect key={`${m}-${i}`} x={PAD.l + slot * i + 1} y={y(n)} width={slot - 2} height={y(0) - y(n)} fill={colour(m)} opacity="0.6">
                    <title>{`${t(`mode.${m}` as TranslationKey)} · ${fmt(i * width)}–${fmt((i + 1) * width)}: ${n}`}</title>
                  </rect>
                ),
            ),
          )}
          {[0, BINS / 4, BINS / 2, (3 * BINS) / 4, BINS].map((i) => (
            <text key={i} x={PAD.l + slot * i} y={H - PAD.b + 14} textAnchor={i === 0 ? 'start' : i === BINS ? 'end' : 'middle'} className="fill-slate-500 text-[10px]">
              {fmt(i * width)}
            </text>
          ))}
        </svg>
        <Legend items={modes.map((m) => ({ label: t(`mode.${m}` as TranslationKey), colour: colour(m) }))} />
      </div>
      <ul className="grid grid-cols-1 gap-1 text-xs text-slate-500 sm:grid-cols-3">
        {modes.map((mode) => {
          const s = byMode[mode];
          const summary = t('admin.stats.runtime.summary')
            .replace('{count}', String(s.count))
            .replace('{p50}', fmt(s.p50))
            .replace('{p95}', fmt(s.p95));
          return (
            <li key={mode}>
              <span className="inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: colour(mode) }} />{' '}
              <span className="font-medium text-slate-700">{t(`mode.${mode}` as TranslationKey)}</span>
              {' — '}
              {summary}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
