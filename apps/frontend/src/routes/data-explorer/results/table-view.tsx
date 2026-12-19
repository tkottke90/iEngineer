import { unitFor, type ExploreRowsResult, type ExploreSource } from '@iracing-engineer/types';
import { humanize } from '../explore-query.utils';
import { formatValue } from './chart.utils';

const CELL = 'border-b border-border px-3 py-1.5';

/** Ranked rows: a column per group, then the value and its sample count. */
export function TableView({
  result,
  source,
  field,
}: {
  result: ExploreRowsResult;
  source: ExploreSource;
  field: string;
}) {
  const dimensions = result.rows[0]?.groups.map((g) => g.dimension) ?? [];
  const unit = unitFor(source, field);
  return (
    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead class="text-left text-xs tracking-widest text-text-muted uppercase">
          <tr>
            <th class={CELL} scope="col">
              #
            </th>
            {dimensions.map((d) => (
              <th key={d} class={CELL} scope="col">
                {d}
              </th>
            ))}
            <th class={`${CELL} text-right`} scope="col">
              {humanize(field)}
              {unit ? ` (${unit})` : ''}
            </th>
            <th class={`${CELL} text-right`} scope="col">
              samples
            </th>
          </tr>
        </thead>
        <tbody class="tabular-nums">
          {result.rows.map((row, i) => (
            <tr key={row.groups.map((g) => g.id).join('|')}>
              <td class={`${CELL} text-text-muted`}>{i + 1}</td>
              {row.groups.map((g) => (
                <td key={g.dimension} class={CELL}>
                  {g.label}
                </td>
              ))}
              <td class={`${CELL} text-right`}>
                {row.value === null ? '—' : formatValue(field, row.value)}
              </td>
              <td class={`${CELL} text-right text-text-muted`}>{row.samples}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
