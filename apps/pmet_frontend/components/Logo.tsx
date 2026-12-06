// The PMET mark: two motifs on a promoter, linked, and "pmet" drawn with round-capped strokes
// (x-height 40, baseline at y 50). Colours follow the theme.

const INK = 'rgb(var(--primary-700))';

/** Two motifs on a promoter, linked: what PMET looks for. A 64 × 64 box. */
export function LogoMark() {
  return (
    <g>
      <path d="M10 44H54" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <path d="M20 36Q32 12 44 36" fill="none" stroke="var(--motif-b)" strokeWidth="3.5" strokeLinecap="round" />
      <rect x="12" y="37" width="16" height="14" rx="3.5" fill="var(--motif-a)" />
      <rect x="36" y="37" width="16" height="14" rx="3.5" fill="var(--motif-b)" />
    </g>
  );
}

function Word() {
  return (
    <g fill="none" stroke={INK} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
      <path d="M0 12V74" />
      <circle cx="20" cy="30" r="20" />
      <path d="M58 50V26a14 14 0 0 1 28 0V50M86 26a14 14 0 0 1 28 0V50" />
      <path d="M172 30A20 20 0 1 0 166.1 44.1M132 30H172" />
      <path d="M190 2V40a10 10 0 0 0 10 10h6M180 14h24" />
    </g>
  );
}

export default function Logo({ className = 'h-7 w-auto' }: { className?: string }) {
  return (
    <svg viewBox="0 -8 308 90" className={className} role="img" aria-label="PMET">
      <g transform="translate(-6 -14) scale(1.45)">
        <LogoMark />
      </g>
      <g transform="translate(94 6) scale(0.95)">
        <Word />
      </g>
    </svg>
  );
}
