import type { ScheduleDetail } from '@iracing-engineer/types';
import { scaleLinear } from 'd3-scale';
import { Panel } from '@/routes/schedule/setup-panels';
import { initials } from '@/routes/schedule/schedule.utils';
import type { Bars, Block } from './schedule-view.utils';

// The plan and the forecast across the whole race (A8, Docs/Specs/schedule-live-view.md §2.3): one row each on one time
// axis, each slot in its driver's colour (dashed when nobody drives it, outlined red with a conflict), the incidents
// across both rows, and a line at now. Preact draws the SVG; d3-scale only maps time to x. A narrow screen scrolls the
// chart sideways in its own box.

const W = 1000;
const M = { l: 76, r: 8, t: 20, b: 6 };
const ROW = 34;
const GAP = 8;
const ROWS = ['plan', 'forecast'] as const;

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
  const x = scaleLinear()
    .domain([bars.startMs, Math.max(bars.endMs, bars.startMs + 1)])
    .range([M.l, W - M.r]);
  const top = (i: number) => M.t + i * (ROW + GAP);
  const h = top(ROWS.length) - GAP + M.b;
  const nowShown = bars.nowMs >= bars.startMs && bars.nowMs <= bars.endMs;
  const colourOf = (userId: number | null) =>
    d.members.find((m) => m.userId === userId)?.colour ?? 'transparent';
  const nameOf = (userId: number | null) =>
    d.members.find((m) => m.userId === userId)?.name ?? null;
  const summary =
    `Plan and forecast: ${bars.plan.length} planned slots, ${bars.forecast.length} forecast` +
    (bars.incidents.length > 0 ? `, ${bars.incidents.length} incidents marked` : '');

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
        opacity={b.state === 'done' ? 0.55 : 1}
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
          <title>{`Slot ${b.slotNo}: ${name ?? 'open'}${b.conflict ? ', availability conflict' : ''}`}</title>
        </rect>
        {w > 28 && (
          <text
            x={x(b.from) + w / 2}
            y={y + ROW / 2 + 4}
            text-anchor="middle"
            class={`text-[12px] font-bold ${b.open ? 'fill-text-muted' : 'fill-black'}`}
          >
            {b.conflict ? '⚠ ' : ''}
            {name ? initials(name) : 'open'}
          </text>
        )}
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
          {bars.hours.map((t, i) => (
            <g key={t} data-hour={i + 1}>
              <line
                x1={x(t)}
                x2={x(t)}
                y1={M.t - 4}
                y2={h - M.b}
                class="stroke-border"
                stroke-width={1}
              />
              <text x={x(t)} y={M.t - 7} text-anchor="middle" class="fill-text-muted text-[11px]">
                {i + 1}h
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
          {bars.incidents.map((s) => (
            <rect
              key={s.from}
              data-incident=""
              x={x(s.from)}
              y={M.t - 4}
              width={Math.max(2, x(s.to) - x(s.from))}
              height={h - M.t - M.b + 4}
              class="fill-danger-500"
              opacity={0.3}
            >
              <title>Incident</title>
            </rect>
          ))}
          {nowShown && (
            <line
              data-now=""
              x1={x(bars.nowMs)}
              x2={x(bars.nowMs)}
              y1={M.t - 6}
              y2={h}
              class="stroke-brand-500"
              stroke-width={2}
            />
          )}
        </svg>
      </div>
      <p class="m-0 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        <span>Faded: driven</span>
        <span>Dashed: no driver</span>
        <span class="text-danger-500">Red outline: availability conflict</span>
        <span class="text-danger-500">Shaded: incident</span>
      </p>
    </Panel>
  );
}
