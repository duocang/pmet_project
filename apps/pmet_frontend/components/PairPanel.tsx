'use client';

import { useEffect, useState, PointerEvent } from 'react';
import { useTranslation } from '@/lib/i18n';

export interface PanelEntry {
  label: string;
  colour: string;
  p: number;
  genes: string[];
  /** All genes of the cluster, for the share. */
  total?: number;
}

interface Props {
  /** Null hides the panel; where it was dragged to is kept for the next pair. */
  pair: { title: string; entries: PanelEntry[] } | null;
  pLabel: string;
  onClose: () => void;
}

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** 2.3e-6 as 2.3 × 10⁻⁶. */
function PValue({ p }: { p: number }) {
  const [digits, exponent] = p.toExponential(1).split('e');
  if (Number(exponent) > -3) return <>{Number(p.toPrecision(2))}</>;
  return (
    <>
      {digits}
      <span className="text-sm font-normal text-slate-600">×10</span>
      <sup className="text-xs font-semibold">{exponent.replace('-', '−')}</sup>
    </>
  );
}

/** The genes of one motif pair, in a panel that can be dragged by its head. */
export default function PairPanel({ pair, pLabel, onClose }: Props) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [tab, setTab] = useState(0);
  const [copied, setCopied] = useState(false);
  const title = pair?.title;

  useEffect(() => {
    setTab(0);
    setCopied(false);
  }, [title]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onResize = () => setOffset({ x: 0, y: 0 }); // or it could be left outside the window
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [onClose]);

  if (!pair) return null;
  const open = pair.entries[tab] ?? pair.entries[0];

  const startDrag = (down: PointerEvent<HTMLElement>) => {
    if ((down.target as Element).closest('button')) return;
    const handle = down.currentTarget;
    const box = handle.parentElement!.getBoundingClientRect();
    handle.setPointerCapture(down.pointerId);
    handle.onpointermove = (move) =>
      setOffset({
        x: offset.x + within(move.clientX - down.clientX, 8 - box.left, window.innerWidth - 8 - box.right),
        // Below the navigation bar, with at least the title in view.
        y: offset.y + within(move.clientY - down.clientY, 72 - box.top, window.innerHeight - 60 - box.top),
      });
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
    };
  };

  return (
    <section
      role="dialog"
      aria-label={title}
      style={{ translate: `${offset.x}px ${offset.y}px` }}
      className="fade-in pointer-events-auto absolute right-0 top-0 z-30 w-[300px] overflow-hidden rounded-xl bg-surface shadow-[0_12px_40px_-8px_rgba(2,12,27,0.35)] ring-1 ring-slate-900/10 dark:ring-white/15 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:w-auto max-sm:rounded-b-none max-sm:![translate:none]"
    >
      <header onPointerDown={startDrag} className="cursor-grab touch-none select-none px-5 pb-4 pt-2.5 active:cursor-grabbing">
        <i className="mx-auto mb-2 block h-1 w-9 rounded-full bg-slate-300" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <h2 className="mono break-words text-base font-semibold leading-snug">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('viz.modal.close')}
            className="-mr-2 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M2 2l10 10M12 2L2 12" />
            </svg>
          </button>
        </div>
        {pair.entries.length === 1 && (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
            <i className="h-2 w-2 rounded-full" style={{ background: open.colour }} />
            {open.label}
          </p>
        )}


      </header>

      {pair.entries.length > 1 && (
        // Every cluster where the pair is significant, side by side; pick one for its genes.
        <div className="border-t border-hairline px-3 py-2">
          <p className="px-2 pb-1 text-[11px] text-slate-500">{t('viz.panel.clusters').replace('{n}', String(pair.entries.length))}</p>
          {pair.entries.map((entry, i) => {
            const on = entry === open;
            return (
              <button
                key={entry.label}
                type="button"
                onClick={() => setTab(i)}
                aria-pressed={on}
                className={`grid w-full grid-cols-[minmax(0,1fr)_3.5rem_3.25rem] items-center gap-2 rounded-md px-2 py-1 text-left text-xs ${on ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: entry.colour }} />
                  <span className="truncate">{entry.label}</span>
                </span>
                <span className="mono text-right">{entry.total ? `${((100 * entry.genes.length) / entry.total).toFixed(1)}%` : entry.genes.length}</span>
                <span className="mono text-right">{entry.p.toExponential(1)}</span>
              </button>
            );
          })}
        </div>
      )}

      <dl className="grid grid-cols-3 gap-2 bg-slate-50 px-5 py-3.5">
        <div className="flex min-w-0 flex-col-reverse">
          <dt className="text-[11px] text-slate-600">{t('viz.panel.genes')}</dt>
          <dd className="mono whitespace-nowrap text-xl font-semibold leading-tight text-slate-900">
            {open.genes.length}
            {open.total ? <span className="text-xs font-normal text-slate-500"> / {open.total}</span> : null}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col-reverse">
          <dt className="text-[11px] text-slate-600">{t('viz.side.share')}</dt>
          <dd className="mono text-xl font-semibold leading-tight text-slate-900">{open.total ? `${((100 * open.genes.length) / open.total).toFixed(1)}%` : '–'}</dd>
        </div>
        <div className="flex min-w-0 flex-col-reverse">
          <dt className="text-[11px] text-slate-600">{pLabel}</dt>
          <dd className="mono whitespace-nowrap text-xl font-semibold leading-tight text-slate-900">
            <PValue p={open.p} />
          </dd>
        </div>
      </dl>

      {open.genes.length > 0 && (
        <div className="px-5 py-4">
          <ul className="mono grid max-h-44 grid-cols-2 [mask-image:linear-gradient(to_bottom,black_85%,transparent)] pb-3 gap-x-4 gap-y-1.5 overflow-y-auto text-[13px] text-slate-700">
            {open.genes.map((gene) => (
              <li key={gene} className="truncate" title={gene}>{gene}</li>
            ))}
          </ul>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(open.genes.join('\n')).then(() => setCopied(true))}
              className="btn-secondary py-2 text-xs"
            >
              {t(copied ? 'viz.panel.copied' : 'viz.panel.copy')}
            </button>
            <button
              type="button"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([open.genes.join('\n') + '\n'], { type: 'text/plain' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `${open.label}_${(title ?? '').replace(/ × /, '_')}_genes.txt`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="btn-secondary py-2 text-xs"
            >
              {t('viz.side.save')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
