'use client';

import { EMPTY } from '@/lib/pairHeatmap';
import { memo, useEffect, useLayoutEffect, useRef, useState, PointerEvent, MouseEvent } from 'react';

const CELL = 24;
const CHAR = 7.3; // width of a label character

export interface Cell {
  row: number;
  col: number;
}

/** Position of a cell in a list that goes through the lower triangle row by row. */
export const cellIndex = (row: number, col: number) => (row * (row - 1)) / 2 + col;

const Cells = memo(function Cells({ fills, size, left }: { fills: string[]; size: number; left: number }) {
  const cells = [];
  for (let row = 1; row < size; row++) {
    for (let col = 0; col < row; col++) {
      const fill = fills[cellIndex(row, col)];
      const empty = EMPTY.has(fill);
      cells.push(
        <rect
          key={`${row}-${col}`}
          data-row={row}
          data-col={col}
          x={left + col * CELL + (empty ? 1.5 : 1)}
          y={(row - 1) * CELL + (empty ? 1.5 : 1)}
          width={CELL - (empty ? 3 : 2)}
          height={CELL - (empty ? 3 : 2)}
          rx={empty ? 2 : 1.5}
          fill={fill}
          stroke={empty ? 'var(--heat-line)' : undefined}
          strokeWidth={empty ? 0.8 : undefined}
          // The wave is for a glance: on a very large table it would only cost time.
          className={size <= 40 ? 'heat-cell' : 'origin-center [transform-box:fill-box]'}
          style={size <= 40 ? { animationDelay: `${-((row + col) % 24) / 6}s` } : undefined}
        />,
      );
    }
  }
  return <>{cells}</>;
});

/** The outline of the lower triangle: one step per row. */
function staircase(size: number, left: number) {
  if (size < 2) return '';
  let d = `M${left} 0`;
  for (let row = 1; row < size; row++) d += `H${left + row * CELL}V${row * CELL}`;
  return `${d}H${left}Z`;
}

/** Size of the drawing, in its own units: the scale it is shown at multiplies these. */
export function heatmapSize(motifs: string[], rowLabels = true) {
  const side = (motifs.length - 1) * CELL;
  const label = Math.max(...motifs.map((m) => m.length)) * CHAR;
  // Without row names, room is still needed for the slanted column names.
  const left = rowLabels ? label + 12 : label * 0.6;
  return { side, label, left, width: left + side + 8, height: side + label * 0.8 + 18 };
}

const cellOf = (event: PointerEvent | MouseEvent): Cell | null => {
  const { row, col } = (event.target as SVGElement).dataset;
  return row && col ? { row: Number(row), col: Number(col) } : null;
};

interface Props {
  motifs: string[];
  /** Colours in cellIndex() order. */
  fills: string[];
  /** The marked cell: outlined, with its row, its column and both labels highlighted. */
  active: Cell | null;
  /** Send a ring out from the marked cell. */
  ripple?: boolean;
  onHover: (cell: Cell | null, event: PointerEvent) => void;
  onSelect: (cell: Cell) => void;
  /** Its size: the drawing is scaled to fit inside. */
  className?: string;
  align?: 'left' | 'centre';
  /** Smallest scale it is drawn at; a narrower box scrolls sideways instead. */
  minScale?: number;
  /**
   * Fit the whole table into the window below where it starts, so it is seen at once.
   * When that would take it below minScale, it fits a whole window instead, a short scroll away.
   */
  fitScreen?: boolean;
  /** Names at the start of each row; a panel beside another can leave them out. */
  rowLabels?: boolean;
  /** Largest scale it is drawn at; a few motifs would otherwise come out oversized. */
  maxScale?: number;
}

/** Lower triangle of a motif by motif table. Row 0 and the last column would be empty, so they are left out. */
export default function PairHeatmap({ motifs, fills, active, ripple = true, onHover, onSelect, className = 'max-h-[82vh]', align = 'centre', minScale = 0, fitScreen = false, rowLabels = true, maxScale = 1.6 }: Props) {
  const cells = useRef<SVGGElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [maxHeight, setMaxHeight] = useState<number>();
  // On a phone the whole table is shown at the width of the screen, however small: never cut off, never scrolled.
  const [phone, setPhone] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia('(max-width: 639px)');
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const size = motifs.length;
  const { side, label, left, width, height } = heatmapSize(motifs, rowLabels);
  const row = active?.row;
  const col = active?.col;

  useEffect(() => {
    if (!ripple || row === undefined || col === undefined || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const all = cells.current?.children;
    for (let r = Math.max(1, row - 9); r <= Math.min(size - 1, row + 9); r++) {
      for (let c = Math.max(0, col - 9); c <= Math.min(r - 1, col + 9); c++) {
        const distance = Math.hypot(r - row, c - col);
        if (distance > 9) continue;
        const peak = 1 - distance / 10;
        all?.[cellIndex(r, c)]?.animate(
          [{}, { transform: `scale(${1 - 0.3 * peak})`, filter: `brightness(${1 + 0.35 * peak})` }, {}],
          { duration: 420, delay: distance * 90, easing: 'ease-in-out' },
        );
      }
    }
  }, [ripple, row, col, size]);

  useLayoutEffect(() => {
    if (!fitScreen || phone) return setMaxHeight(undefined);
    const measure = () => {
      const top = (svg.current?.getBoundingClientRect().top ?? 0) + window.scrollY;
      const below = window.innerHeight - top - 24;
      const smallest = height * minScale;
      setMaxHeight(Math.max(smallest, below >= smallest ? below : window.innerHeight - 112));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [fitScreen, height, minScale, phone]);

  const labelClass = (on: boolean) => (on ? 'fill-primary-700 font-bold' : 'fill-slate-600');

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${width} ${height}`}
      className={`heatmap ${align === 'centre' ? 'mx-auto' : ''} w-full select-none font-mono text-[12px] ${className}`}
      style={{
        maxWidth: width * maxScale,
        minWidth: phone ? undefined : minScale && width * minScale,
        maxHeight,
      }}
      preserveAspectRatio={align === 'centre' ? 'xMidYMin' : 'xMinYMin'}
      aria-hidden="true"
      onPointerOver={(e) => {
        const cell = cellOf(e);
        if (cell) onHover(cell, e);
      }}
      onPointerLeave={(e) => onHover(null, e)}
      onClick={(e) => {
        const cell = cellOf(e);
        if (cell) onSelect(cell);
      }}
    >
      {/* The triangle as one shape under its cells, so its outline shows even when most cells are empty. */}
      <path d={staircase(size, left)} fill="var(--heat-bed)" stroke="var(--heat-edge)" strokeWidth="1" strokeLinejoin="round" />
      <g ref={cells} className="cursor-pointer">
        <Cells fills={fills} size={size} left={left} />
      </g>
      {row !== undefined && col !== undefined && (
        <g className="pointer-events-none">
          <g className="fill-slate-900" opacity="0.1">
            <rect x={left} y={(row - 1) * CELL} width={row * CELL} height={CELL} />
            <rect x={left + col * CELL} y={col * CELL} width={CELL} height={side - col * CELL} />
          </g>
          <rect
            x={left + col * CELL}
            y={(row - 1) * CELL}
            width={CELL}
            height={CELL}
            rx="2"
            fill="none"
            className="stroke-slate-900"
            strokeWidth="2"
          />
        </g>
      )}
      {rowLabels && motifs.slice(1).map((m, i) => (
        <text key={m} x={left - 8} y={i * CELL + CELL / 2 + 4} textAnchor="end" className={labelClass(row === i + 1)}>{m}</text>
      ))}
      {motifs.slice(0, -1).map((m, i) => (
        <text
          key={m}
          transform={`translate(${left + i * CELL + CELL / 2 + 4} ${side + 12}) rotate(-52)`}
          textAnchor="end"
          className={labelClass(col === i)}
        >
          {m}
        </text>
      ))}
    </svg>
  );
}
