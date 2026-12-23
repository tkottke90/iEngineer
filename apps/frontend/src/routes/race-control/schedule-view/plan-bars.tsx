import type { ScheduleDetail } from '@iracing-engineer/types';
import { scaleLinear } from 'd3-scale';
import { useId } from 'preact/hooks';
import { Panel } from '@/routes/schedule/setup-panels';
import { clock, initials } from '@/routes/schedule/schedule.utils';
import { widenAround, type Bars, type Block, type IncidentSpan } from './schedule-view.utils';

// The plan and the forecast across the whole race (A8, Docs/Specs/schedule-live-view.md §2.3): one row each on one time
// axis, each slot in its driver's colour (dashed when nobody drives it, outlined red with a conflict), each incident
// hatched red on the forecast row until the car is back on track (Docs/Specs/schedule-incident-panel.md §6), and a
// line at now. Preact draws the SVG; d3-scale only maps time to x. A narrow screen scrolls the
// chart sideways in its own box.

const W = 1000;
// The top strip holds the cursor's time, the bottom one a tick every 2 h from the start, at its time of day
// (Docs/Specs/schedule-incident-panel.md §7).
const M = { l: 76, r: 8, t: 26, b: 22 };
const PILL_H = 18;
const ROW = 34;
const GAP = 8;
const ROWS = ['plan', 'forecast'] as const;
/** An incident of a minute is under 2 units on a 12 h race: this keeps it and its stripes in sight. */
const MIN_INCIDENT_W = 12;
// The mockup's stripes: the danger colour and a darker one toward black. Written out whole, since Tailwind only builds
// the classes it finds in the source.
const INCIDENT_STRIPE = 'stroke-[color-mix(in_srgb,var(--color-danger-500)_40%,black)]';
const INCIDENT_SWATCH =
  'bg-[repeating-linear-gradient(135deg,var(--color-danger-500)_0_3px,color-mix(in_srgb,var(--color-danger-500)_40%,black)_3px_6px)]';

/** `Tow and repair, 18:42 to ~18:44`: to an end, an expected return, or now. */
const incidentTitle = (s: IncidentSpan) =>
  `${s.what}, ${clock(new Date(s.from).toISOString())} to ${
    s.until === 'now'
      ? 'now'
      : `${s.until === 'expected' ? '~' : ''}${clock(new Date(s.to).toISOString())}`
  }`;

export function PlanBars({
  d,
  bars,
  planLabel = 'Plan',
  note,
}: {
  d: ScheduleDetail;
  bars: Bars;
  /** `Preview` while the plan row shows a way to adjust (A13). */
  planLabel?: string;
  note?: string;
}) {
  const labels = { plan: planLabel, forecast: 'Forecast' };
  // A pattern's id is page-wide: one per chart, so a second chart never draws with the first one's.
  const chartId = useId();
  const hatchId = `done-hatch-${chartId}`;
  const incidentHatchId = `incident-hatch-${chartId}`;
  const x = scaleLinear()
    .domain([bars.startMs, Math.max(bars.endMs, bars.startMs + 1)])
    .range([M.l, W - M.r]);
  const top = (i: number) => M.t + i * (ROW + GAP);
  const rowsBottom = top(ROWS.length) - GAP;
  const h = rowsBottom + M.b;
  const nowShown = bars.nowMs >= bars.startMs && bars.nowMs <= bars.endMs;
  const nowText = clock(new Date(bars.nowMs).toISOString());
  // Kept whole inside the chart near its edges; roughly 6.5 units a character at 11 px bold.
  const pillW = `Now ${nowText}`.length * 6.5 + 16;
  const pillX = Math.min(Math.max(0, x(bars.nowMs) - pillW / 2), W - pillW);
  const colourOf = (userId: number | null) =>
    d.members.find((m) => m.userId === userId)?.colour ?? 'transparent';
  const nameOf = (userId: number | null) =>
    d.members.find((m) => m.userId === userId)?.name ?? null;
  const summary =
    `Plan and forecast: ${bars.plan.length} planned slots, ${bars.forecast.length} forecast` +
    (bars.incidents.length > 0 ? `, ${bars.incidents.length} incidents marked` : '') +
    (nowShown ? `, now ${nowText}` : '');

  const labelOf = (b: Block) => {
    const name = nameOf(b.driverId);
    return `${b.conflict ? '⚠ ' : ''}${name ? initials(name) : 'open'}`;
  };
  // A driven slot is striped, not faded: a faded fill leaves no label colour at 4.5:1 on every member colour
  // (Docs/Specs/schedule-chip-contrast.md).
  const hatched = (b: Block) => b.state === 'done' && !b.open;

  const block = (row: 'plan' | 'forecast', b: Block, y: number) => {
    const w = Math.max(1, x(b.to) - x(b.from));
    const name = nameOf(b.driverId);
    return (
      <g
        key={`${row}:${b.slotNo}`}
        data-row={row}
        data-slot={b.slotNo}
        data-open={b.open ? '' : undefined}
        data-conflict={b.conflict ? '' : undefined}
        data-done={b.state === 'done' ? '' : undefined}
      >
        <rect
          x={x(b.from) + 1}
          y={y}
          width={Math.max(1, w - 2)}
          height={ROW}
          rx={3}
          fill={b.open ? 'transparent' : colourOf(b.driverId)}
          class={b.conflict ? 'stroke-danger-500' : b.open ? 'stroke-text-muted' : 'stroke-border'}
          stroke-width={b.conflict ? 3 : 1}
          stroke-dasharray={b.open ? '5 4' : undefined}
        >
          <title>{`Slot ${b.slotNo}: ${name ?? 'open'}${b.conflict ? ', availability conflict' : ''}${b.state === 'done' ? ', driven' : ''}`}</title>
        </rect>
        {hatched(b) && (
          <rect
            x={x(b.from) + 1}
            y={y}
            width={Math.max(1, w - 2)}
            height={ROW}
            rx={3}
            fill={`url(#${hatchId})`}
            pointer-events="none"
          />
        )}
      </g>
    );
  };

  // Drawn after the incidents, so an incident's tint never lies over a label.
  const label = (row: 'plan' | 'forecast', b: Block, y: number) => {
    const w = Math.max(1, x(b.to) - x(b.from));
    if (w <= 28) return null;
    const text = labelOf(b);
    const cx = x(b.from) + w / 2;
    const backing = Math.min(w - 6, Array.from(text).length * 8 + 10);
    return (
      <g key={`${row}:${b.slotNo}:label`} pointer-events="none">
        {/* A driven bar's stripes stop short of its label, which sits on the plain colour. */}
        {hatched(b) && (
          <rect
            x={cx - backing / 2}
            y={y + ROW / 2 - 9}
            width={backing}
            height={18}
            rx={2}
            fill={colourOf(b.driverId)}
          />
        )}
        <text
          x={cx}
          y={y + ROW / 2 + 4}
          text-anchor="middle"
          class={`text-[12px] font-bold ${b.open ? 'fill-text-muted' : 'fill-void'}`}
        >
          {text}
        </text>
      </g>
    );
  };

  return (
    <Panel
      title="Plan vs forecast"
      action={note && <span class="text-xs font-bold text-brand-500">{note}</span>}
    >
      <div class="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${h}`} class="w-full min-w-[40rem]" role="img" aria-label={summary}>
          <defs>
            <pattern
              id={hatchId}
              width={7}
              height={7}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={7}
                class="stroke-void"
                stroke-width={3}
                opacity={0.35}
              />
            </pattern>
            <pattern
              id={incidentHatchId}
              width={6}
              height={6}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width={6} height={6} class="fill-danger-500" />
              <line x1={0} y1={0} x2={0} y2={6} class={INCIDENT_STRIPE} stroke-width={3} />
            </pattern>
          </defs>
          {bars.ticks.map((t) => (
            <g key={t} data-tick="">
              <line
                x1={x(t)}
                x2={x(t)}
                y1={M.t - 2}
                y2={rowsBottom + 4}
                class="stroke-border"
                stroke-width={1}
              />
              <text
                x={x(t)}
                y={rowsBottom + 16}
                // The race end's tick sits on the chart's right edge: its time ends there.
                text-anchor={x(t) > W - 24 ? 'end' : 'middle'}
                class="fill-text-muted text-[11px]"
              >
                {clock(new Date(t).toISOString())}
              </text>
            </g>
          ))}
          {ROWS.map((row, i) => (
            <g key={row}>
              <text
                x={M.l - 8}
                y={top(i) + ROW / 2 + 4}
                text-anchor="end"
                class="fill-text-muted text-[12px] font-bold uppercase"
              >
                {labels[row]}
              </text>
              {bars[row].map((b) => block(row, b, top(i)))}
            </g>
          ))}
          {bars.incidents.map((s) => {
            // A short mark grows around its span, so the cursor in it stays in it.
            const { x: mx, w } = widenAround(x(s.from), x(s.to), MIN_INCIDENT_W, M.l, W - M.r);
            return (
              <rect
                key={s.from}
                data-incident=""
                data-row="forecast"
                x={mx}
                y={top(1)}
                width={w}
                height={ROW}
                rx={2}
                fill={`url(#${incidentHatchId})`}
                class="stroke-danger-500"
                stroke-width={1}
              >
                <title>{incidentTitle(s)}</title>
              </rect>
            );
          })}
          {ROWS.map((row, i) => bars[row].map((b) => label(row, b, top(i))))}
          {nowShown && (
            <>
              <line
                data-now=""
                x1={x(bars.nowMs)}
                x2={x(bars.nowMs)}
                y1={2 + PILL_H}
                y2={rowsBottom + 4}
                class="stroke-brand-500"
                stroke-width={2}
              />
              <g data-now-label="" pointer-events="none">
                <rect
                  x={pillX}
                  y={2}
                  width={pillW}
                  height={PILL_H}
                  rx={PILL_H / 2}
                  class="fill-brand-500"
                />
                <text
                  x={pillX + pillW / 2}
                  y={2 + PILL_H / 2 + 4}
                  text-anchor="middle"
                  class="fill-void text-[11px] font-bold"
                >
                  {`Now ${nowText}`}
                </text>
              </g>
            </>
          )}
        </svg>
      </div>
      <p class="m-0 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        <span>Striped: driven</span>
        <span>Dashed: no driver</span>
        <span class="text-danger-500">Red outline: availability conflict</span>
        <span class="inline-flex items-center gap-1.5">
          <span aria-hidden="true" class={`inline-block size-3 rounded-[2px] ${INCIDENT_SWATCH}`} />
          Off track, tow and repair
        </span>
      </p>
    </Panel>
  );
}
