import { scaleLinear } from 'd3-scale';
import { line as d3line } from 'd3-shape';
import { useState } from 'preact/hooks';
import type { ExplorerLine, ExplorerSlice } from '@iracing-engineer/types';
import {
  carLabel,
  dashFor,
  domainOf,
  driverLabel,
  entitiesOf,
  entityOf,
  flipsY,
  formatPoint,
  gapRuns,
  isFlagged,
  lineLabel,
  nearestPoint,
  visiblePoints,
} from './model.js';

const W = 960;
const H = 380;
const M = { l: 64, r: 120, t: 18, b: 40 };

const colorOf = (slot: number | null): string =>
  slot === null ? 'var(--series-other)' : `var(--series-${slot + 1})`;

export interface ChartProps {
  slice: ExplorerSlice;
  showFlagged: boolean;
}

export function Chart({ slice, showFlagged }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const entities = entitiesOf(slice);
  const { x: xd, y: yd } = domainOf(slice, showFlagged);
  const x = scaleLinear()
    .domain(xd)
    .range([M.l, W - M.r]);
  const y = scaleLinear()
    .domain(yd)
    .range(flipsY(slice.point) ? [M.t, H - M.b] : [H - M.b, M.t]);
  const xTicks = x.ticks(10);
  // Ranks are whole numbers: a fractional tick would round to a repeated label.
  const isRank = slice.point === 'position' || slice.point === 'class_position';
  const yTicks = isRank
    ? y.ticks(Math.min(10, Math.ceil(yd[1] - yd[0]))).filter(Number.isInteger)
    : y.ticks(6);
  const stintAxis = slice.axis === 'stint';
  const single = slice.selectedCars.length === 1 && !stintAxis;

  const path = (l: ExplorerLine) =>
    d3line<{ x: number; y: number | null }>()
      .defined((p) => p.y !== null)
      .x((p) => x(p.x))
      .y((p) => y(p.y as number))(visiblePoints(l, showFlagged)) ?? '';

  const onMove = (e: MouseEvent) => {
    const svg = (e.currentTarget as SVGRectElement).ownerSVGElement!;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(x.invert(Math.min(Math.max(px, M.l), W - M.r)));
  };

  // Stint bands only make sense for one car: with several they would overlap.
  const bands = single
    ? slice.stints
        .filter((s) => s.startLap !== null)
        .map((s, i, all) => {
          const next = all[i + 1];
          const end = s.endLap ?? next?.startLap ?? xd[1];
          return { s, a: Math.max(s.startLap as number, xd[0]), b: Math.min(end, xd[1]) };
        })
        .filter((b) => b.b > b.a)
    : [];

  const hovered =
    hover === null
      ? []
      : slice.lines.map((l) => ({ l, p: nearestPoint(visiblePoints(l, showFlagged), hover) }));
  const hx = hover === null ? null : x(hover);

  return (
    <div class="explorer__chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${slice.point} by ${stintAxis ? 'lap in stint' : 'lap'}`}
      >
        <defs>
          <pattern
            id="nodata"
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
              stroke="var(--muted)"
              stroke-width="1"
              opacity="0.5"
            />
          </pattern>
        </defs>

        {bands.map(({ s, a, b }, i) => (
          <g key={`b${s.carIdx}-${s.stintNo}`}>
            <rect
              x={x(a)}
              y={M.t}
              width={Math.max(0, x(b) - x(a))}
              height={H - M.t - M.b}
              fill={i % 2 === 0 ? 'var(--surface-2)' : 'transparent'}
            />
            <text x={x(a) + 4} y={M.t + 11} class="explorer__band">
              {s.driverId ? driverLabel(slice, s.driverId) : `stint ${s.stintNo}`}
            </text>
          </g>
        ))}

        {yTicks.map((t) => (
          <g key={`y${t}`}>
            <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} class="explorer__grid" />
            <text x={M.l - 8} y={y(t) + 4} text-anchor="end" class="explorer__tick">
              {formatPoint(slice.point, t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={`x${t}`} x={x(t)} y={H - M.b + 16} text-anchor="middle" class="explorer__tick">
            {t}
          </text>
        ))}
        <text x={(M.l + W - M.r) / 2} y={H - 6} text-anchor="middle" class="explorer__tick">
          {stintAxis ? 'lap in stint' : 'lap'}
        </text>

        {slice.lines.map((l) => {
          const slot = entities.get(entityOf(slice, l))?.slot ?? null;
          const col = colorOf(slot);
          return (
            <g key={l.id}>
              {/* A strip along the top where this line has no value; a line with no value at all is named below the chart. */}
              {gapRuns(visiblePoints(l, showFlagged)).map(([a, b]) =>
                visiblePoints(l, showFlagged).some((p) => p.y !== null) ? (
                  <rect
                    key={`${l.id}-${a}`}
                    x={x(a)}
                    y={M.t}
                    width={Math.max(2, x(b) - x(a))}
                    height={8}
                    fill="url(#nodata)"
                    stroke={col}
                    stroke-width="1"
                  />
                ) : null,
              )}
              <path
                d={path(l)}
                fill="none"
                stroke={col}
                stroke-width="2"
                stroke-linejoin="round"
                stroke-linecap="round"
                stroke-dasharray={dashFor(l.stintNo)}
              />
              {(slice.point === 'lap_time' || slice.point === 'fuel_used') &&
                visiblePoints(l, showFlagged).map(
                  (p) =>
                    p.y !== null && (
                      <circle
                        key={`${l.id}-${p.x}`}
                        cx={x(p.x)}
                        cy={y(p.y)}
                        r={4}
                        fill={isFlagged(p) ? 'var(--surface)' : col}
                        stroke={isFlagged(p) ? col : 'var(--surface)'}
                        stroke-width={2}
                      />
                    ),
                )}
            </g>
          );
        })}

        {slice.metricLines.map((m) => {
          if (m.value === null) return null;
          const line = slice.lines.find((l) =>
            m.driverId ? l.driverId === m.driverId : l.carIdx === m.carIdx,
          );
          const col = colorOf(line ? (entities.get(entityOf(slice, line))?.slot ?? null) : null);
          const who = m.driverId ? driverLabel(slice, m.driverId) : carLabel(slice, m.carIdx ?? 0);
          return (
            <g key={`m${m.driverId ?? m.carIdx}`}>
              <line
                x1={M.l}
                x2={W - M.r}
                y1={y(m.value)}
                y2={y(m.value)}
                stroke={col}
                stroke-width="1.5"
                stroke-dasharray="4 4"
              />
              <text x={W - M.r + 6} y={y(m.value) + 4} class="explorer__tick">
                {formatPoint(slice.point, m.value)}
                {m.partial ? '*' : ''} · n={m.samples} · {who}
              </text>
            </g>
          );
        })}

        {!stintAxis &&
          slice.pitStops.map((p) => (
            <path
              key={`p${p.carIdx}-${p.enteredAt}`}
              d={`M${x(p.lap)} ${H - M.b - 6}l6 6l-6 6l-6 -6z`}
              fill={colorOf(
                entities.get(`car${p.carIdx}`)?.slot ??
                  (p.driverId ? (entities.get(p.driverId)?.slot ?? null) : null),
              )}
              stroke="var(--surface)"
              stroke-width="2"
            >
              <title>
                {`${carLabel(slice, p.carIdx)} pit, lap ${p.lap}: ${p.durationS.toFixed(1)} s` +
                  (p.fuelAdded !== null ? `, +${p.fuelAdded.toFixed(1)} L` : '') +
                  (p.repairLeftAtEntry ? `, repair left ${p.repairLeftAtEntry.toFixed(0)} s` : '')}
              </title>
            </path>
          ))}

        {hx !== null && <line x1={hx} x2={hx} y1={M.t} y2={H - M.b} class="explorer__cross" />}
        <rect
          x={M.l}
          y={M.t}
          width={W - M.l - M.r}
          height={H - M.t - M.b}
          fill="transparent"
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        />
      </svg>

      {hx !== null && hovered.length > 0 && (
        <div
          class="explorer__tip"
          style={{
            left: `${(hx / W) * 100}%`,
            transform: hx > W * 0.6 ? 'translateX(-105%)' : 'translateX(8px)',
          }}
        >
          <strong>
            {stintAxis ? `lap ${Math.round(hover!)} of the stint` : `lap ${hover!.toFixed(1)}`}
          </strong>
          {hovered.map(({ l, p }) => (
            <div key={l.id}>
              <span
                class="explorer__swatch"
                style={{ background: colorOf(entities.get(entityOf(slice, l))?.slot ?? null) }}
              />
              {lineLabel(slice, l)}: {p ? formatPoint(slice.point, p.y) : 'no data'}
              {p?.otherCarIdx != null && ` (${carLabel(slice, p.otherCarIdx)})`}
              {p && isFlagged(p) && ` · ${p.flags!.join(', ').replace(/_/g, ' ')}`}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
