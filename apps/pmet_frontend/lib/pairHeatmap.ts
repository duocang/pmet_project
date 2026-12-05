import { cellIndex } from '@/components/PairHeatmap';

export interface Entry {
  cluster: string;
  pAdj: number;
  genes: string[];
}

interface Row {
  cluster: string;
  motif1: string;
  motif2: string;
  p_adj_bonf: number;
  genes: string[];
}

export interface Heatmap {
  clusters: string[];
  /** Strongest first, the same order in every panel. */
  motifs: string[];
  /** One per cluster, or a single one without a title for all clusters together. */
  panels: { title?: string; cells: (Entry[] | undefined)[] }[];
  /** Range of -log10(p.adj), shared by the panels. */
  min: number;
  max: number;
}

// Weak and strong end of each cluster's colour. The light ones are GRADIENTS in
// scripts/plotting/heatmaps.py, which draws the PNGs sent with the results.
const THEMES = {
  light: {
    clusters: [
      ['#fac3c3', '#ed3333'],
      ['#a2d5f5', '#1a94bc'],
      ['#baeed3', '#40a070'],
      ['#fda67a', '#fc6315'],
      ['#f9cb8b', '#f9a633'],
      ['#bb7fa9', '#8b2671'],
      ['#47484c', '#2f2f35'],
    ],
    overlap: '#000000',
    empty: '#f3f6f9',
  },
  dark: {
    clusters: [
      ['#6b353a', '#ff6b6b'],
      ['#24546a', '#4db8dc'],
      ['#285f48', '#5fc793'],
      ['#6b4228', '#ff8f57'],
      ['#665029', '#f9b95a'],
      ['#5f3653', '#d978c0'],
      ['#4a5d59', '#cfdcd8'],
    ],
    overlap: '#ffffff',
    empty: '#132a28',
  },
};
export type Theme = keyof typeof THEMES;

/** Cells without a significant pair: drawn faintly, with a thin outline. */
export const EMPTY = new Set([THEMES.light.empty, THEMES.dark.empty]);

export const overlapColour = (theme: Theme) => THEMES[theme].overlap;
export const clusterColours = (clusters: string[], cluster: string, theme: Theme) =>
  THEMES[theme].clusters[Math.max(0, clusters.indexOf(cluster)) % THEMES[theme].clusters.length];

export const logP = (p: number) => -Math.log10(Math.max(p, 1e-300));

/** `shown` limits it to some clusters (all when left out); `together` draws them in one panel. */
export function buildHeatmap(
  filtered: Record<string, Row[]>,
  motifsOf: Record<string, string[]>,
  { shown: only, together = false }: { shown?: string[]; together?: boolean } = {},
): Heatmap | null {
  const clusters = Object.keys(filtered).sort();
  const shown = only?.length ? clusters.filter((c) => only.includes(c)) : clusters;
  const wanted = new Set(shown.flatMap((c) => motifsOf[c] ?? []));
  const rows = shown.flatMap((c) => filtered[c]).filter((r) => wanted.has(r.motif1) && wanted.has(r.motif2) && r.motif1 !== r.motif2);
  if (rows.length === 0) return null;

  const score = new Map<string, number>();
  for (const r of rows) {
    for (const m of [r.motif1, r.motif2]) score.set(m, (score.get(m) ?? 0) + logP(r.p_adj_bonf));
  }
  const motifs = [...wanted].sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0) || a.localeCompare(b));
  const position = new Map(motifs.map((m, i) => [m, i]));

  const panels: Heatmap['panels'] = together ? [{ cells: [] }] : shown.map((title) => ({ title, cells: [] }));
  let min = Infinity;
  let max = -Infinity;
  for (const r of rows) {
    const [a, b] = [position.get(r.motif1)!, position.get(r.motif2)!];
    const { cells } = panels[together ? 0 : shown.indexOf(r.cluster)];
    const at = cellIndex(Math.max(a, b), Math.min(a, b));
    (cells[at] ??= []).push({ cluster: r.cluster, pAdj: r.p_adj_bonf, genes: r.genes });
    min = Math.min(min, logP(r.p_adj_bonf));
    max = Math.max(max, logP(r.p_adj_bonf));
  }
  return { clusters, motifs, panels, min, max };
}

function mix(from: string, to: string, share: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${[1, 3, 5].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * share)).join(',')})`;
}

/** The colour of every cell of a panel, in cellIndex() order. */
export function fills({ motifs, clusters, panels, min, max }: Heatmap, panel: number, theme: Theme): string[] {
  return Array.from({ length: cellIndex(motifs.length, 0) }, (_, i) => {
    const entries = panels[panel].cells[i];
    if (!entries) return THEMES[theme].empty;
    if (entries.length > 1) return THEMES[theme].overlap;
    const [weak, strong] = clusterColours(clusters, entries[0].cluster, theme);
    return mix(weak, strong, max > min ? (logP(entries[0].pAdj) - min) / (max - min) : 1);
  });
}

/** Save all panels as one PNG, always in the light colours. */
export function savePng(heatmap: Heatmap, heading: string, filename: string) {
  const { motifs, clusters, panels, min, max } = heatmap;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = (size: number, weight = 400) => `${weight} ${size}px system-ui, -apple-system, sans-serif`;

  const CELL = 26;
  const PAD = 32;
  const HEADER = 56; // of the image, and of each panel
  ctx.font = font(13);
  const label = Math.max(...motifs.map((m) => ctx.measureText(m).width)) + 10;
  const side = (motifs.length - 1) * CELL;
  const width = Math.max(label + side, 420);
  const height = HEADER + side + label;
  const cols = panels.length <= 3 ? panels.length : Math.ceil(Math.sqrt(panels.length));
  const total = [PAD + cols * (width + PAD), PAD + HEADER + Math.ceil(panels.length / cols) * (height + PAD)];

  const scale = Math.min(2, 16000 / Math.max(...total)); // browsers refuse larger canvases
  [canvas.width, canvas.height] = total.map((n) => Math.floor(n * scale));
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, total[0], total[1]);
  const text = (value: string, x: number, y: number, colour: string, style: string, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = colour;
    ctx.font = style;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  };
  text('PMET', PAD, PAD + 18, '#0f172a', font(22, 700));
  text(heading, PAD, PAD + 40, '#475569', font(14));

  panels.forEach(({ title }, p) => {
    ctx.save();
    ctx.translate(PAD + (p % cols) * (width + PAD), PAD + HEADER + Math.floor(p / cols) * (height + PAD));

    // Colour key: the gradient of this cluster, or the colours of all of them.
    let x = 0;
    for (const cluster of title ? [title] : clusters) {
      const [weak, strong] = clusterColours(clusters, cluster, 'light');
      text(cluster, x, 24, strong, font(16, 700));
      x += ctx.measureText(cluster).width + 12;
      const key = ctx.createLinearGradient(x, 0, x + 70, 0);
      key.addColorStop(0, weak);
      key.addColorStop(1, strong);
      ctx.fillStyle = key;
      ctx.fillRect(x, 13, 70, 11);
      x += 90;
    }
    text(`-log10(p.adj) ${min.toFixed(1)} – ${max.toFixed(1)}`, x, 23, '#475569', font(12));

    ctx.translate(label, HEADER);
    const colours = fills(heatmap, p, 'light');
    for (let row = 1; row < motifs.length; row++) {
      for (let col = 0; col < row; col++) {
        // On paper, a faint cell needs a little more grey to be seen.
        ctx.fillStyle = EMPTY.has(colours[cellIndex(row, col)]) ? '#eaeef3' : colours[cellIndex(row, col)];
        ctx.fillRect(col * CELL + 1, (row - 1) * CELL + 1, CELL - 2, CELL - 2);
      }
      text(motifs[row], -8, (row - 0.5) * CELL + 4, '#334155', font(13), 'right');
    }
    motifs.slice(0, -1).forEach((motif, col) => {
      ctx.save();
      ctx.translate((col + 0.5) * CELL + 4, side + 8);
      ctx.rotate(-Math.PI / 2);
      text(motif, 0, 0, '#334155', font(13), 'right');
      ctx.restore();
    });
    ctx.restore();
  });

  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }, 'image/png');
}
