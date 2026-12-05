'use client';

import { useEffect, useState, PointerEvent } from 'react';
import { useTranslation } from '@/lib/i18n';

export interface PanelEntry {
  label: string;
  colour: string;
  p: number;
  genes: string[];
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
      <span className="text-base font-normal text-slate-600"> × 10</span>
      <sup className="text-sm font-semibold">{exponent.replace('-', '−')}</sup>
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
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {pair.entries.map((entry, i) => (
            <button
              key={entry.label}
              type="button"
              disabled={pair.entries.length === 1}
              onClick={() => setTab(i)}
              aria-pressed={entry === open}
              className={entry === open ? 'text-slate-700' : 'text-slate-500 hover:text-slate-900'}
            >
              <i className={`mr-1.5 inline-block h-2 w-2 rounded-full ${entry === open ? '' : 'opacity-40'}`} style={{ background: entry.colour }} />
              {entry.label}
            </button>
          ))}
        </p>
      </header>

      <dl className="grid grid-cols-2 bg-slate-50 px-5 py-3.5">
        <div className="flex flex-col-reverse">
          <dt className="text-xs text-slate-600">{t('viz.panel.genes')}</dt>
          <dd className="mono text-2xl font-semibold leading-tight text-slate-900">{open.genes.length}</dd>
        </div>
        <div className="flex flex-col-reverse">
          <dt className="text-xs text-slate-600">{pLabel}</dt>
          <dd className="mono text-2xl font-semibold leading-tight text-slate-900">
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
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(open.genes.join('\n')).then(() => setCopied(true))}
            className="btn-secondary mt-4 w-full py-2 text-xs"
          >
            {t(copied ? 'viz.panel.copied' : 'viz.panel.copy')}
          </button>
        </div>
      )}
    </section>
  );
}
