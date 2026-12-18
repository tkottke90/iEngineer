import type { ExploreModel } from '@/models/explore-query.model';

/** The last result in the chosen view. */
export function ResultView({ model }: { model: ExploreModel }) {
  const result = model.result.value;
  if (!result) return null;
  if (result.shape === 'value') {
    return <p class="ht-readout">{result.value === null ? 'No data' : result.value}</p>;
  }
  const count = result.shape === 'rows' ? result.rows.length : result.series.length;
  return <p class="text-sm text-text-muted">{count === 0 ? 'No data' : `${count} ${result.shape}`}</p>;
}
