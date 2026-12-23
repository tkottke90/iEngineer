import type { ScheduleDetail } from '@iracing-engineer/types';
import { scaleLinear } from 'd3-scale';
import { createContext, type ComponentProps } from 'preact';
import { useContext, useId } from 'preact/hooks';
import { Panel } from '@/routes/schedule/setup-panels';
import { clock, initials } from '@/routes/schedule/schedule.utils';
import {
  type Bars,
  type Block as SlotBar,
  type ForecastBar,
  type RepairBar,
} from './schedule-view.utils';

// The plan and the forecast across the whole race (A8, Docs/Specs/schedule-live-view.md §2.3): one row each on one time
// axis, each slot in its driver's colour (dashed when nobody drives it, outlined red with a conflict), each incident
// a block of the forecast row, hatched red and to scale, from the crash until the car is back on track, with the slot
// it fell in cut around it (Docs/Specs/schedule-incident-panel.md §6, §8), and a line at now. Every bar is a `Block`. Preact draws the SVG; d3-scale only maps time to x. A narrow screen scrolls the
// chart sideways in its own box.

const W = 1000;
// The top strip holds the cursor's time, the bottom one a tick every 2 h from the start, at its time of day
// (Docs/Specs/schedule-incident-panel.md §7).
const M = { l: 76, r: 8, t: 26, b: 22 };
/** The time cursor's flag: its height, how many units a character of its time takes (11 px bold), and its notch. */
const FLAG_H = 18;
const FLAG_CHAR_W = 6.5;
const FLAG_NOTCH = 6;
const ROW = 34;
const GAP = 8;
const ROWS = ['plan', 'forecast'] as const;
// The mockup's stripes: the danger colour and a darker one toward black. Written out whole, since Tailwind only builds
// the classes it finds in the source.
const INCIDENT_STRIPE = 'stroke-[color-mix(in_srgb,var(--color-danger-500)_40%,black)]';
const INCIDENT_SWATCH =
  'bg-[repeating-linear-gradient(135deg,var(--color-danger-500)_0_3px,color-mix(in_srgb,var(--color-danger-500)_40%,black)_3px_6px)]';

/**
 * The stripes a block can carry, drawn once per chart in its `<defs>` and named by a block's `hatch`. A driven slot is
 * striped, not faded: a faded fill leaves no label colour at 4.5:1 on every member colour
 * (Docs/Specs/schedule-chip-contrast.md). An incident is the mockup's red with a darker stripe.
 */
const HATCHES = {
  done: { size: 7, base: null, stripe: 'stroke-void', width: 3, opacity: 0.35 },
  incident: { size: 6, base: 'fill-danger-500', stripe: INCIDENT_STRIPE, width: 3, opacity: 1 },
} as const;
type Hatch = keyof typeof HATCHES;

/** A block's edge: plain, dashed for nobody, thick red for a conflict, thin red for an incident. */
const OUTLINES = {
  plain: { class: 'stroke-border', width: 1, dash: undefined },
  open: { class: 'stroke-text-muted', width: 1, dash: '5 4' },
  conflict: { class: 'stroke-danger-500', width: 3, dash: undefined },
  danger: { class: 'stroke-danger-500', width: 1, dash: undefined },
} as const;
type Outline = keyof typeof OUTLINES;

/** Narrower than this, a block's label would not fit: it is left off. */
const LABEL_MIN_W = 28;
const BLOCK_RX = 3;

// A pattern's id is page-wide: each chart names its own, so a second chart never draws with the first one's.
const ChartId = createContext('');
const hatchId = (chart: string, hatch: Hatch) => `${hatch}-hatch-${chart}`;

/** `Tow and repair, 18:42 to ~18:44`: to an end, an expected return, or now. */
const incidentTitle = (s: RepairBar) =>
  `${s.what}, ${clock(new Date(s.from).toISOString())} to ${
    s.until === 'now'
      ? 'now'
      : `${s.until === 'expected' ? '~' : ''}${clock(new Date(s.to).toISOString())}`
  }`;

export function PlanBars({
  d,
  bars,
  forecastLabel = 'Forecast',
  note,
}: {
  d: ScheduleDetail;
  bars: Bars;
  /** `Preview` while the forecast row shows a way to adjust (A13). */
  forecastLabel?: string;
  note?: string;
}) {
  const labels = { plan: 'Plan', forecast: forecastLabel };
  const chartId = useId();
  const x = scaleLinear()
    .domain([bars.startMs, Math.max(bars.endMs, bars.startMs + 1)])
    .range([M.l, W - M.r]);
  const top = (i: number) => M.t + i * (ROW + GAP);
  const rowsBottom = top(ROWS.length) - GAP;
  const h = rowsBottom + M.b;
  const nowShown = bars.nowMs >= bars.startMs && bars.nowMs <= bars.endMs;
  const nowText = clock(new Date(bars.nowMs).toISOString());
  const member = (userId: number | null) => d.members.find((m) => m.userId === userId);
  const repairs = bars.forecast.filter((b) => b.kind === 'repair').length;
  const forecastSlots = new Set(
    bars.forecast.flatMap((b) => (b.kind === 'slot' ? [b.slotNo] : [])),
  );
  const summary =
    `Plan and forecast: ${bars.plan.length} planned slots, ${forecastSlots.size} forecast` +
    (repairs > 0 ? `, ${repairs} incidents marked` : '') +
    (nowShown ? `, now ${nowText}` : '');

  return (
    <Panel
      title="Plan vs forecast"
      action={note && <span class="text-xs font-bold text-brand-500">{note}</span>}
    >
      <ChartId.Provider value={chartId}>
        <div class="overflow-x-auto">
          <svg
            viewBox={`0 0 ${W} ${h}`}
            class="w-full min-w-[40rem]"
            role="img"
            aria-label={summary}
          >
            <defs>
              <HatchPatterns />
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
                {(bars[row] as readonly ForecastBar[]).map((b) =>
                  b.kind === 'repair' ? (
                    <RepairSlot
                      key={`${row}:repair:${b.from}`}
                      span={b}
                      x0={x(b.from)}
                      x1={x(b.to)}
                      y={top(i)}
                    />
                  ) : (
                    <RaceSlot
                      key={`${row}:${b.slotNo}:${b.from}`}
                      row={row}
                      slot={b}
                      x0={x(b.from)}
                      x1={x(b.to)}
                      y={top(i)}
                      colour={member(b.driverId)?.colour}
                      name={member(b.driverId)?.name ?? null}
                    />
                  ),
                )}
              </g>
            ))}
            {nowShown && (
              <ClockTime
                ms={bars.nowMs}
                x={x(bars.nowMs)}
                top={2}
                bottom={rowsBottom + 4}
                min={M.l}
                max={W}
              />
            )}
          </svg>
        </div>
      </ChartId.Provider>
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

/** Each of `HATCHES` as an SVG pattern, under this chart's ids. */
function HatchPatterns() {
  const chart = useContext(ChartId);
  return (
    <>
      {(Object.keys(HATCHES) as Hatch[]).map((kind) => {
        const h = HATCHES[kind];
        return (
          <pattern
            key={kind}
            id={hatchId(chart, kind)}
            width={h.size}
            height={h.size}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            {h.base && <rect width={h.size} height={h.size} class={h.base} />}
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={h.size}
              class={h.stripe}
              stroke-width={h.width}
              opacity={h.opacity}
            />
          </pattern>
        );
      })}
    </>
  );
}

type BlockProps = Omit<ComponentProps<'g'>, 'x' | 'y' | 'label' | 'title'> & {
  /** Where it starts, how wide, and its row's top, in chart units. Every block is one row tall. */
  x: number;
  w: number;
  y: number;
  /** Its fill; none leaves it see-through (a slot nobody drives). */
  color?: string;
  hatch?: Hatch;
  outline?: Outline;
  /** Inset a unit at its start or end, so neighbours never touch: the gap is the pit stop. On unless turned off. */
  padStart?: boolean;
  padEnd?: boolean;
  /** Centred on it, once it is wider than `LABEL_MIN_W`. */
  label?: string;
  /** The label in the muted text colour, for a see-through block. */
  muted?: boolean;
  /** What it is, on hover and for the record. */
  title: string;
};

/**
 * The bar every row of the chart is drawn with: one row tall, inset a unit at each end so neighbours never touch (a
 * flush edge turns its inset off), its stripes from `HATCHES`, and a label that shows only where it fits. On a striped block the label sits on a patch of
 * the plain colour, so it keeps its contrast. `data-*` attributes go on its group.
 */
function Block({
  x,
  w,
  y,
  color,
  hatch,
  outline = 'plain',
  padStart = true,
  padEnd = true,
  label,
  muted,
  title,
  ...rest
}: BlockProps) {
  const chart = useContext(ChartId);
  const edge = OUTLINES[outline];
  const bx = x + (padStart ? 1 : 0);
  const bw = Math.max(1, w - (padStart ? 1 : 0) - (padEnd ? 1 : 0));
  const cx = x + w / 2;
  const labelled = label !== undefined && w > LABEL_MIN_W;
  const backing = labelled ? Math.min(w - 6, Array.from(label).length * 8 + 10) : 0;
  return (
    <g {...rest}>
      <rect
        x={bx}
        y={y}
        width={bw}
        height={ROW}
        rx={BLOCK_RX}
        fill={color ?? 'transparent'}
        class={edge.class}
        stroke-width={edge.width}
        stroke-dasharray={edge.dash}
      >
        <title>{title}</title>
      </rect>
      {hatch && (
        <rect
          x={bx}
          y={y}
          width={bw}
          height={ROW}
          rx={BLOCK_RX}
          fill={`url(#${hatchId(chart, hatch)})`}
          pointer-events="none"
        />
      )}
      {labelled && (
        <g pointer-events="none">
          {hatch && color && (
            <rect
              x={cx - backing / 2}
              y={y + ROW / 2 - 9}
              width={backing}
              height={18}
              rx={2}
              fill={color}
            />
          )}
          <text
            x={cx}
            y={y + ROW / 2 + 4}
            text-anchor="middle"
            class={`text-[12px] font-bold ${muted ? 'fill-text-muted' : 'fill-void'}`}
          >
            {label}
          </text>
        </g>
      )}
    </g>
  );
}

/** A slot on the plan or forecast row: its driver's colour and initials, striped once driven. */
function RaceSlot({
  row,
  slot,
  x0,
  x1,
  y,
  colour,
  name,
}: {
  row: 'plan' | 'forecast';
  slot: SlotBar;
  x0: number;
  x1: number;
  y: number;
  colour: string | undefined;
  name: string | null;
}) {
  const done = slot.state === 'done';
  return (
    <Block
      data-row={row}
      data-slot={slot.slotNo}
      data-open={slot.open ? '' : undefined}
      data-conflict={slot.conflict ? '' : undefined}
      data-done={done ? '' : undefined}
      padStart={!slot.cutStart}
      padEnd={!slot.cutEnd}
      x={x0}
      w={Math.max(1, x1 - x0)}
      y={y}
      color={slot.open ? undefined : (colour ?? 'transparent')}
      hatch={done && !slot.open ? 'done' : undefined}
      outline={slot.conflict ? 'conflict' : slot.open ? 'open' : 'plain'}
      label={`${slot.conflict ? '⚠ ' : ''}${name ? initials(name) : 'open'}`}
      muted={slot.open}
      title={`Slot ${slot.slotNo}: ${name ?? 'open'}${slot.conflict ? ', availability conflict' : ''}${done ? ', driven' : ''}`}
    />
  );
}

/**
 * An incident in the forecast row's sequence, striped red and exactly as wide as the time it covers: from the crash
 * until the car is back on track. It sits flush against the slot pieces around it, and has no label.
 */
function RepairSlot({ span, x0, x1, y }: { span: RepairBar; x0: number; x1: number; y: number }) {
  return (
    <Block
      data-incident=""
      data-row="forecast"
      x={x0}
      w={Math.max(1, x1 - x0)}
      y={y}
      hatch="incident"
      outline="danger"
      padStart={false}
      padEnd={false}
      title={incidentTitle(span)}
    />
  );
}

/**
 * The cursor at the current time (A8): a pole down through the rows with a flag hanging from its top that reads
 * "Now 09:37". The flag trails behind the pole (to its left, on the side the race has been); where there is no room
 * for it there, between `min` and the pole, it flies ahead of the pole instead. Only hours and minutes show, so the
 * colon is a span of its own that blinks once a second to show the clock is running (steady with reduced motion).
 * `top` is the flag's top and the pole's; the pole runs down to `bottom`.
 */
function ClockTime({
  ms,
  x,
  top,
  bottom,
  min,
  max,
}: {
  /** The time, in epoch milliseconds. */
  ms: number;
  /** The pole's x. */
  x: number;
  top: number;
  bottom: number;
  /** The flag stays between these. */
  min: number;
  max: number;
}) {
  const time = clock(new Date(ms).toISOString());
  const at = time.indexOf(':');
  const hours = at < 0 ? time : time.slice(0, at);
  const minutes = at < 0 ? '' : time.slice(at + 1);
  const w = `Now ${time}`.length * FLAG_CHAR_W + 16 + FLAG_NOTCH;
  const behind = x - w >= min || x + w > max;
  // The flag's free end, with a notch cut into it, as a flag's tail is.
  const end = behind ? x - w : x + w;
  const dir = behind ? 1 : -1;
  const mid = top + FLAG_H / 2;
  const points = [
    [x, top],
    [end, top],
    [end + dir * FLAG_NOTCH, mid],
    [end, top + FLAG_H],
    [x, top + FLAG_H],
  ]
    .map((p) => p.join(','))
    .join(' ');
  // The text sits in the body, between the pole and the notch.
  const centre = (x + end + dir * FLAG_NOTCH) / 2;
  return (
    <>
      <line
        data-now=""
        x1={x}
        x2={x}
        y1={top}
        y2={bottom}
        class="stroke-brand-500"
        stroke-width={2}
      />
      <g data-now-label="" data-side={behind ? 'behind' : 'ahead'} pointer-events="none">
        <polygon points={points} class="fill-brand-500" />
        <text x={centre} y={mid + 4} text-anchor="middle" class="fill-void text-[11px] font-bold">
          {`Now ${hours}`}
          {at >= 0 && (
            <tspan data-colon="" class="animate-blink motion-reduce:animate-none">
              :
            </tspan>
          )}
          {minutes}
        </text>
      </g>
    </>
  );
}
