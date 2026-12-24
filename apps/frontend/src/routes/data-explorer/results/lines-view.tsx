import type {
  ExploreAxis,
  ExploreSeries,
  ExploreSeriesResult,
  RelativePick,
} from '@iracing-engineer/types';
import { useSignal, type Signal } from '@preact/signals';
import { useId } from 'preact/hooks';
import { scaleLinear, type ScaleLinear } from 'd3-scale';
import { line as d3line } from 'd3-shape';
import {
  PICK_LABELS,
  humanize,
  type FlagsMode,
  type GapsMode,
  type LineWidth,
  type YRange,
} from '../explore-query.utils';
import {
  autoYDomain,
  axisLabel,
  domainOf,
  formatValue,
  formatX,
  gapRuns,
  groupLabel,
  nearestPoint,
  seriesColour,
  stepOf,
  withMissingSteps,
} from './chart.utils';

const W = 960;
const H = 380;
const M = { l: 64, r: 24, t: 18, b: 40 };
/** Past this many steps along x the point markers would run into each other, so only the lines are drawn. */
const MAX_MARKED_STEPS = 60;

export interface LinesViewProps {
  result: ExploreSeriesResult;
  field: string;
  axis: ExploreAxis;
  /** Flagged laps (in, out, invalid): left out as gaps, or drawn as hollow points. */
  flags?: FlagsMode;
  gaps?: GapsMode;
  lineWidth?: LineWidth;
  /** The y axis set by hand; absent or null fits it to the values. */
  yRange?: YRange | null;
  /** Names for relative picks other than the explorer's ("Followed car" for `player` in Race Control). */
  pickLabels?: PickLabels;
}

export type PickLabels = Partial<Record<RelativePick, string>>;

/** A line's name: the relative picks that chose it, then its groups ("Car ahead · #23 Apex"). */
export function lineLabel(s: ExploreSeries, field: string, pickLabels: PickLabels = {}): string {
  const label = groupLabel(s.groups, humanize(field));
  const names = { ...PICK_LABELS, ...pickLabels };
  return s.pick?.length ? [s.pick.map((p) => names[p]).join(', '), label].join(' · ') : label;
}

/**
 * One line per group along the axis, ported from the hub's session explorer chart. A null point is a gap: the path
 * breaks there and a hatched strip marks it, never a drop to 0. The hover lives in its own component, so moving the
 * pointer redraws only the crosshair and the tooltip.
 */
export function LinesView({
  result,
  field,
  axis,
  flags = 'hide',
  gaps = 'break',
  lineWidth = 2,
  yRange,
  pickLabels,
}: LinesViewProps) {
  const hover = useSignal<number | null>(null);
  const id = useId();
  const tapped = useSignal<string | null>(null);
  const domain = domainOf(result.series);
  const xd = domain.x;
  const yd = yRange ?? autoYDomain(result.series, gaps === 'zero');
  const step = stepOf(result.series, axis);
  const x = scaleLinear()
    .domain(xd)
    .range([M.l, W - M.r]);
  const y = scaleLinear()
    .domain(yd)
    .range([H - M.b, M.t]);
  // Laps and stints are whole numbers: a fractional tick would repeat a label. The lap distance is in tenths.
  const xTicks = axis === 'lapDistance' ? x.ticks(10) : x.ticks(10).filter(Number.isInteger);
  // A hidden flagged lap is missing data, as any other.
  const drawnPoints = (s: ExploreSeries) => {
    const shown =
      flags === 'hide' ? s.points.map((p) => (p.flags ? { x: p.x, y: null } : p)) : s.points;
    if (gaps === 'connect') return shown.filter((p) => p.y !== null);
    if (gaps === 'break') return withMissingSteps(shown, step);
    return withMissingSteps(shown, step, xd[0], xd[1]).map((p) =>
      p.y === null ? { x: p.x, y: 0 } : p,
    );
  };
  const colourOfCar = (carIdx: number) => {
    const i = result.series.findIndex((s) => s.carIdx === carIdx);
    return seriesColour(Math.max(0, i));
  };
  const yTicks = y.ticks(6);
  const marked =
    new Set(result.series.flatMap((s) => s.points.map((p) => p.x))).size <= MAX_MARKED_STEPS;
  const path = d3line<{ x: number; y: number | null }>()
    .defined((p) => p.y !== null)
    .x((p) => x(p.x))
    .y((p) => y(p.y as number));

  const onMove = (e: MouseEvent) => {
    const svg = (e.currentTarget as SVGRectElement).ownerSVGElement!;
    const r = svg.getBoundingClientRect();
    const px = r.width > 0 ? ((e.clientX - r.left) / r.width) * W : M.l;
    hover.value = x.invert(Math.min(Math.max(px, M.l), W - M.r));
  };

  return (
    <div class="relative flex flex-col gap-3">
      {/* Below 640 px the chart scrolls sideways rather than shrinking its labels past reading. */}
      <div class="overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          class="w-full min-w-160"
          role="img"
          aria-label={`${humanize(field)} by ${axisLabel(axis).toLowerCase()}`}
        >
          <defs>
            {/* A range set by hand can leave values outside it: they are cut at the plot's edge. */}
            <clipPath id={`${id}-plot`}>
              <rect
                x={M.l - 6}
                y={M.t - 6}
                width={W - M.l - M.r + 12}
                height={H - M.t - M.b + 12}
              />
            </clipPath>
            <pattern
              id="explore-nodata"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--color-text-muted)"
                stroke-width="1"
                opacity="0.5"
              />
            </pattern>
          </defs>
          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line
                x1={M.l}
                x2={W - M.r}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--color-border)"
                stroke-width="1"
              />
              <text x={M.l - 8} y={y(t) + 4} text-anchor="end" class="fill-text-muted text-[12px]">
                {formatValue(field, t)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text
              key={`x${t}`}
              x={x(t)}
              y={H - M.b + 16}
              text-anchor="middle"
              class="fill-text-muted text-[12px]"
            >
              {formatX(axis, t)}
            </text>
          ))}
          <text
            x={(M.l + W - M.r) / 2}
            y={H - 6}
            text-anchor="middle"
            class="fill-text-muted text-[12px]"
          >
            {axisLabel(axis)}
          </text>
          {result.series.map((s, i) => {
            const colour = seriesColour(i);
            const drawn = s.points.some((p) => p.y !== null);
            const points = s.points.filter(
              (p) => p.y !== null && (p.flags ? flags === 'hollow' : marked),
            );
            return (
              <g
                key={s.groups.map((g) => g.id).join('|')}
                data-testid="series"
                clip-path={`url(#${id}-plot)`}
              >
                {drawn &&
                  gaps === 'break' &&
                  gapRuns(s.points).map(([a, b]) => (
                    <rect
                      key={`gap${a}`}
                      data-testid="gap"
                      x={x(a)}
                      y={M.t}
                      width={Math.max(2, x(b) - x(a))}
                      height={8}
                      fill="url(#explore-nodata)"
                      stroke={colour}
                      stroke-width="1"
                    />
                  ))}
                {s.reference != null && (
                  <line
                    data-testid="reference"
                    x1={M.l}
                    x2={W - M.r}
                    y1={y(s.reference)}
                    y2={y(s.reference)}
                    stroke={colour}
                    stroke-width="1.5"
                    stroke-dasharray="6 4"
                  />
                )}
                {/* Cuts the line back inside each ring, so the gap around the dot stays empty. */}
                <mask id={`${id}-${i}`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}>
                  <rect width={W} height={H} fill="white" />
                  {points.map((p) => (
                    <circle key={p.x} cx={x(p.x)} cy={y(p.y as number)} r="5" fill="black" />
                  ))}
                </mask>
                <path
                  mask={`url(#${id}-${i})`}
                  d={path(drawnPoints(s)) ?? ''}
                  fill="none"
                  stroke={colour}
                  stroke-width={lineWidth}
                  stroke-linejoin="round"
                  stroke-linecap="round"
                />
                {/* A ring and a dot; a flagged lap drawn hollow is the ring alone. */}
                {points.map((p) => (
                  <g
                    key={`p${p.x}`}
                    data-testid={p.flags ? 'flagged' : 'point'}
                    transform={`translate(${x(p.x)} ${y(p.y as number)})`}
                  >
                    {p.flags && <title>{p.flags.map((f) => f.replace('_', ' ')).join(', ')}</title>}
                    <circle r="5" fill="none" stroke={colour} stroke-width="1.5" />
                    {!p.flags && <circle r="2" fill={colour} />}
                  </g>
                ))}
              </g>
            );
          })}
          <Crosshair hover={hover} x={x} />
          <rect
            x={M.l}
            y={M.t}
            width={W - M.l - M.r}
            height={H - M.t - M.b}
            fill="transparent"
            onMouseMove={onMove}
            onMouseLeave={() => (hover.value = null)}
          />
          {/* After the hover area, so a tap reaches them. */}
          {(result.markers ?? []).map((m, i) => (
            <g
              key={`m${i}`}
              data-testid="marker"
              class="cursor-pointer"
              onClick={() => (tapped.value = tapped.value === m.label ? null : m.label)}
            >
              <title>{m.label}</title>
              <line
                x1={x(m.x)}
                x2={x(m.x)}
                y1={H - M.b - 10}
                y2={H - M.b}
                stroke={colourOfCar(m.carIdx)}
                stroke-width="2"
              />
              <line
                x1={x(m.x)}
                x2={x(m.x)}
                y1={H - M.b - 14}
                y2={H - M.b}
                stroke="transparent"
                stroke-width="10"
              />
            </g>
          ))}
        </svg>
      </div>
      {tapped.value && (
        <p role="status" class="m-0 text-xs text-text-muted">
          {tapped.value}
        </p>
      )}
      <Tooltip
        hover={hover}
        x={x}
        result={result}
        field={field}
        axis={axis}
        step={step}
        pickLabels={pickLabels}
      />
      <ul class="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
        {result.series.map((s, i) => (
          <li key={s.groups.map((g) => g.id).join('|')} class="flex items-center gap-1.5">
            <span
              class="inline-block h-0.5 w-4"
              style={{ background: seriesColour(i) }}
              aria-hidden="true"
            />
            {lineLabel(s, field, pickLabels)}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Scale = ScaleLinear<number, number>;

function Crosshair({ hover, x }: { hover: Signal<number | null>; x: Scale }) {
  if (hover.value === null) return null;
  const hx = x(hover.value);
  return (
    <line
      x1={hx}
      x2={hx}
      y1={M.t}
      y2={H - M.b}
      stroke="var(--color-text-muted)"
      stroke-dasharray="3 3"
    />
  );
}

function Tooltip({
  hover,
  x,
  result,
  field,
  axis,
  step,
  pickLabels,
}: {
  step: number;
  hover: Signal<number | null>;
  x: Scale;
  result: ExploreSeriesResult;
  field: string;
  axis: ExploreAxis;
  pickLabels?: PickLabels;
}) {
  const at = hover.value;
  if (at === null) return null;
  const hx = x(at);
  return (
    <div
      role="status"
      class="ht-plate pointer-events-none absolute top-4 z-10 p-2 text-xs"
      style={{
        left: `${(hx / W) * 100}%`,
        transform: hx > W * 0.6 ? 'translateX(-105%)' : 'translateX(8px)',
      }}
    >
      <strong>
        {axisLabel(axis)} {formatX(axis, at)}
      </strong>
      {result.series.map((s, i) => {
        // A line with nothing here says so, rather than quoting its nearest value from far off.
        const near = nearestPoint(s.points, at);
        const p = near && Math.abs(near.x - at) <= step / 2 ? near : null;
        return (
          <div key={s.groups.map((g) => g.id).join('|')} class="flex items-center gap-1.5">
            <span
              class="inline-block h-2 w-2"
              style={{ background: seriesColour(i) }}
              aria-hidden="true"
            />
            {lineLabel(s, field, pickLabels)}: {p ? formatValue(field, p.y) : 'No data'}
          </div>
        );
      })}
    </div>
  );
}
