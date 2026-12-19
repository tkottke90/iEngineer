import type { ExploreRowsResult } from '@iracing-engineer/types';
import { scaleLinear } from 'd3-scale';
import { humanize } from '../explore-query.utils';
import { formatValue, groupLabel, seriesColour } from './chart.utils';

const W = 960;
const ROW = 28;
const M = { l: 240, r: 96, t: 8, b: 8 };

/** One horizontal bar per group, in the table's order. A group with no data gets no bar, never one of length 0. */
export function BarsView({ result, field }: { result: ExploreRowsResult; field: string }) {
  const values = result.rows.flatMap((r) => (r.value === null ? [] : [r.value]));
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const x = scaleLinear()
    .domain([lo, hi === lo ? lo + 1 : hi])
    .range([M.l, W - M.r]);
  const h = M.t + M.b + ROW * result.rows.length;
  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      class="w-full"
      role="img"
      aria-label={`${humanize(field)} by group`}
    >
      {result.rows.map((row, i) => {
        const y = M.t + i * ROW;
        const label = groupLabel(row.groups, humanize(field));
        return (
          <g key={row.groups.map((g) => g.id).join('|')} data-testid="bar-row">
            <text x={M.l - 8} y={y + ROW / 2 + 4} text-anchor="end" class="fill-text text-[13px]">
              {label}
            </text>
            {row.value !== null && (
              <rect
                x={Math.min(x(0), x(row.value))}
                y={y + 4}
                width={Math.max(1, Math.abs(x(row.value) - x(0)))}
                height={ROW - 8}
                fill={seriesColour(0)}
              >
                <title>{`${label}: ${formatValue(field, row.value)}`}</title>
              </rect>
            )}
            <text
              x={row.value === null ? M.l + 4 : Math.max(x(0), x(row.value)) + 6}
              y={y + ROW / 2 + 4}
              class="fill-text-muted text-[12px]"
            >
              {formatValue(field, row.value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
