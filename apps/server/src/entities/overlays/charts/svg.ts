// The overlay charts as SVG strings (Docs/Specs/overlay-charts.md). Pure. A chart is loaded as an image, so it can use
// no overlay CSS and no web font; every string from outside is escaped.
import { laptime } from '../browser/filters.js';

export interface ChartSize {
  width: number;
  height: number;
  title: string;
  /** Where a chart with a legend puts it; above by default. */
  legend?: LegendAt;
}

export const LEGEND_POSITIONS = ['above', 'below', 'left', 'right'] as const;
export type LegendAt = (typeof LEGEND_POSITIONS)[number];

export interface CompareRow {
  label: string;
  name: string;
  /** Null: no data. */
  seconds: number | null;
}

export interface StintPoint {
  stint: number;
  driverId: string | null;
  seconds: number;
  /** The stint in progress. */
  open: boolean;
}

export const MAX_STINTS = 12;

const TEXT = '#e4e4e4';
const MUTED = '#9a9a9a';
const ACCENT = '#a3ce42';
const GRID = '#4a4a4a';
const DRIVER_COLOURS = [ACCENT, '#4fb3ff', '#ffb347', '#e0573c', '#c58cff', '#4fe0c0'];

const esc = (s: string) =>
  s
    // Characters XML 1.0 cannot carry at all would make the whole image unreadable.
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const n = (v: number) => String(Math.round(v * 10) / 10);

function text(
  x: number,
  y: number,
  value: string,
  { size = 16, fill = TEXT, anchor = 'start', weight = 400 } = {},
): string {
  return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}">${esc(value)}</text>`;
}

const dot = (x: number, y: number, r: number, colour: string, open = false) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${open ? 'none' : colour}" stroke="${colour}" stroke-width="2"/>`;

function frame({ width, height }: ChartSize, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"><rect width="${width}" height="${height}" rx="8" fill="#151515" fill-opacity="0.85"/>${body}</svg>`;
}

const heading = (size: ChartSize) =>
  text(16, 28, size.title.toUpperCase(), { size: 14, fill: MUTED, weight: 700 });

/**
 * Maps lap times onto `from`…`to`. The domain never starts at zero (two lap times would look identical), and is at
 * least half a second wide so a dead heat still has a scale.
 */
function scale(values: number[], from: number, to: number, minPad = 0.25) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.25, minPad);
  const min = lo - pad;
  const max = hi + pad;
  const at = (v: number) => from + ((v - min) / (max - min)) * (to - from);
  return { at, min, max };
}

/**
 * The legend and the room left for the plot: a row above or below it, or a column beside it, at most 180 wide and
 * never more than 28% of the chart; the column is as narrow as its names allow.
 */
function withLegend(entries: readonly { label: string; colour: string }[], size: ChartSize) {
  const { width, height, legend: at = 'above' } = size;
  const plot = { left: 76, right: width - 16, top: 68, bottom: height - 30 };
  // As wide as the longest name needs, at about 7.5 a character, so the plot keeps the rest.
  const longest = Math.max(0, ...entries.map((e) => e.label.length));
  // Space that sets a row legend apart from the plot; less on a short chart, which has none to spare.
  const margin = Math.min(18, height * 0.05);
  const column = Math.min(width * 0.28, 180, longest * 7.5 + 32);
  const rowStep = (width - 32) / Math.max(entries.length, 3);
  let place: (i: number) => { x: number; y: number };
  let room = rowStep;
  if (at === 'left' || at === 'right') {
    plot.top = 48;
    const x = at === 'left' ? 16 : width - column;
    if (at === 'left') plot.left += column;
    else plot.right -= column;
    place = (i) => ({ x, y: plot.top + 8 + i * 22 });
    room = column;
  } else {
    if (at === 'below') {
      plot.top = 48;
      plot.bottom = height - 54 - margin;
    } else {
      plot.top += margin;
    }
    const y = at === 'below' ? height - 16 : 45;
    place = (i) => ({ x: 16 + rowStep * i, y });
  }
  const svg = entries
    .map(({ label, colour }, i) => {
      const { x, y } = place(i);
      return (
        dot(x + 5, y, 5, colour) +
        text(x + 16, y + 5, cut(label, Math.max(8, Math.floor((room - 16) / 7))), { size: 13 })
      );
    })
    .join('');
  return { plot, svg };
}

export function placeholderSvg(message: string, size: ChartSize): string {
  const middle = { anchor: 'middle' };
  return frame(
    size,
    text(size.width / 2, size.height / 2 - 6, size.title.toUpperCase(), {
      ...middle,
      size: 12,
      fill: MUTED,
      weight: 700,
    }) + text(size.width / 2, size.height / 2 + 16, message, middle),
  );
}

export function compareSvg(rows: readonly CompareRow[], size: ChartSize): string {
  const known = rows.flatMap((r) => (r.seconds === null ? [] : [r.seconds]));
  if (known.length === 0) return placeholderSvg('No laps yet', size);
  const { width, height } = size;
  const track = { from: width * 0.66, to: width - 24 };
  const x = scale(known, track.from, track.to);
  const top = 40;
  const rowH = (height - top - 8) / rows.length;
  const font = Math.max(10, Math.min(20, rowH * 0.4, width / 32));
  const base = rows[0].seconds;

  const body = rows.map((r, i) => {
    const y = top + rowH * i + rowH / 2;
    const colour = i === 0 ? ACCENT : TEXT;
    let gap = '';
    if (i > 0 && r.seconds !== null && base !== null) {
      const d = r.seconds - base;
      gap = `${d > 0 ? '+' : d < 0 ? '-' : '±'}${Math.abs(d).toFixed(2)}`;
    }
    return [
      text(16, y + font / 3, r.label, { size: font, fill: MUTED }),
      text(width * 0.13, y + font / 3, cut(r.name, 16), { size: font }),
      text(width * 0.52, y + font / 3, r.seconds === null ? '—' : laptime(r.seconds), {
        size: font,
        fill: colour,
        anchor: 'end',
        weight: 700,
      }),
      text(width * 0.63, y + font / 3, gap, { size: font * 0.85, fill: MUTED, anchor: 'end' }),
      `<line x1="${n(track.from)}" y1="${n(y)}" x2="${n(track.to)}" y2="${n(y)}" stroke="${GRID}"/>`,
      r.seconds === null ? '' : dot(x.at(r.seconds), y, font * 0.4, colour),
    ].join('');
  });
  // The dots carry no axis, so say which way is better.
  const faster = text(track.from, 28, '◀ faster', { size: 13, fill: MUTED });
  return frame(size, heading(size) + faster + body.join(''));
}

export function stintSvg(
  all: readonly StintPoint[],
  names: ReadonlyMap<string, string>,
  size: ChartSize,
): string {
  if (all.length === 0) return placeholderSvg('No laps yet', size);
  const points = all.slice(-MAX_STINTS);
  const drivers = [...new Set(points.map((p) => p.driverId))];
  const colourOf = (id: string | null) =>
    DRIVER_COLOURS[drivers.indexOf(id) % DRIVER_COLOURS.length];
  const nameOf = (id: string | null) => (id === null ? 'Unknown' : (names.get(id) ?? id));
  const { plot, svg: legend } = withLegend(
    drivers.map((id) => ({ label: nameOf(id), colour: colourOf(id) })),
    size,
  );
  // Slower is higher, as on a lap time axis.
  const y = scale(
    points.map((p) => p.seconds),
    plot.bottom,
    plot.top,
  );
  const step = (plot.right - plot.left) / points.length;
  const font = Math.max(9, Math.min(14, step / 5));

  const ticks = [y.min, (y.min + y.max) / 2, y.max].map(
    (v) =>
      `<line x1="${plot.left}" y1="${n(y.at(v))}" x2="${n(plot.right)}" y2="${n(y.at(v))}" stroke="${GRID}" stroke-opacity="0.6"/>` +
      text(plot.left - 8, y.at(v) + 4, laptime(v), { size: 11, fill: MUTED, anchor: 'end' }),
  );

  const marks = points.map((p, i) => {
    const px = plot.left + step * i + step / 2;
    const py = y.at(p.seconds);
    return (
      dot(px, py, 6, colourOf(p.driverId), p.open) +
      text(px, py - 11, laptime(p.seconds), { size: font, anchor: 'middle' }) +
      text(px, plot.bottom + 20, `S${p.stint}${p.open ? ' (now)' : ''}`, {
        size: font,
        fill: MUTED,
        anchor: 'middle',
      })
    );
  });

  return frame(size, heading(size) + legend + ticks.join('') + marks.join(''));
}

export interface LinePoint {
  x: number;
  y: number;
}

export interface LineSeries {
  label: string;
  /** Oldest first, sparse: a missing x is a gap. */
  points: readonly LinePoint[];
  /** The newest point comes from the lap or stint in progress. */
  partial: boolean;
}

export interface LineAxes {
  /** `L` for laps, `S` for stints. */
  x: 'L' | 'S';
  /** How many of the newest x numbers are drawn. */
  last: number;
  format: (v: number) => string;
  /** The least room above and below the values, in their unit. */
  minPad: number;
  /** Set when lower is faster. */
  faster: boolean;
}

export function lineSvg(series: readonly LineSeries[], axes: LineAxes, size: ChartSize): string {
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return placeholderSvg('No data yet', size);
  // Every line shares the axis: the newest `last` numbers up to the highest any entry has.
  const newest = Math.max(...all.map((p) => p.x));
  const oldest = Math.max(newest - axes.last + 1, Math.min(...all.map((p) => p.x)));
  const shown = series.map((s) => ({ ...s, points: s.points.filter((p) => p.x >= oldest) }));

  const { width } = size;
  const { plot, svg: legend } = withLegend(
    shown.map((s, i) => ({
      label: s.points.length ? s.label : `${s.label} · no data`,
      colour: DRIVER_COLOURS[i],
    })),
    size,
  );
  const y = scale(
    shown.flatMap((s) => s.points.map((p) => p.y)),
    plot.bottom,
    plot.top,
    axes.minPad,
  );
  const span = newest - oldest;
  const step = (plot.right - plot.left) / (span + 1);
  const at = (x: number) => plot.left + step * (x - oldest) + step / 2;

  const ticks = [y.min, (y.min + y.max) / 2, y.max].map(
    (v) =>
      `<line x1="${plot.left}" y1="${n(y.at(v))}" x2="${n(plot.right)}" y2="${n(y.at(v))}" stroke="${GRID}" stroke-opacity="0.6"/>` +
      text(plot.left - 8, y.at(v) + 4, axes.format(v), { size: 11, fill: MUTED, anchor: 'end' }),
  );
  // Only as many x labels as fit.
  const every = Math.max(1, Math.ceil((span + 1) / Math.max(1, (plot.right - plot.left) / 44)));
  const xLabels = Array.from({ length: span + 1 }, (_, i) => oldest + i)
    .filter((x) => (newest - x) % every === 0)
    .map((x) =>
      text(at(x), plot.bottom + 20, `${axes.x}${x}`, { size: 11, fill: MUTED, anchor: 'middle' }),
    );

  const lines = shown.map((s, i) => {
    const colour = DRIVER_COLOURS[i];
    // A new stroke after every missing number: a gap is never bridged.
    const path = s.points
      .map((p, k) => {
        const join = k > 0 && p.x - s.points[k - 1].x === 1;
        return `${join ? 'L' : 'M'}${n(at(p.x))} ${n(y.at(p.y))}`;
      })
      .join('');
    const marks = s.points.map((p, k) =>
      dot(at(p.x), y.at(p.y), 3, colour, s.partial && k === s.points.length - 1),
    );
    return (
      (path ? `<path d="${path}" fill="none" stroke="${colour}" stroke-width="2"/>` : '') +
      marks.join('')
    );
  });

  const faster = axes.faster
    ? text(width - 16, 28, '▼ faster', { size: 13, fill: MUTED, anchor: 'end' })
    : '';
  return frame(
    size,
    heading(size) + faster + legend + ticks.join('') + lines.join('') + xLabels.join(''),
  );
}
