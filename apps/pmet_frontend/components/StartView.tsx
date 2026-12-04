// A small motif by motif triangle, one string per row: colour levels 0 to 3.
const TRIANGLE = ['1', '31', '120', '0231', '10012'];

/** A page that has nothing to show yet: a centred title with the first step below it. */
export default function StartView({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[68vh] max-w-2xl flex-col justify-center text-center">
      <svg viewBox="0 0 70 70" className="mx-auto mb-6 h-20 w-20" aria-hidden="true">
        {TRIANGLE.flatMap((row, y) =>
          Array.from(row, (level, x) => (
            <rect key={`${x}-${y}`} x={x * 14 + 1} y={y * 14 + 1} width="12" height="12" rx="1.5" fill={`var(--cell-${level})`} />
          )),
        )}
      </svg>
      <h1 className="page-title">{title}</h1>
      <p className="mb-9 mt-3 text-slate-600">{intro}</p>
      {children}
    </div>
  );
}
