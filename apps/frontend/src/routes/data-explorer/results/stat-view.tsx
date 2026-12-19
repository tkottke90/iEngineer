import { unitFor, type ExploreSource, type ExploreValueResult } from '@iracing-engineer/types';
import { formatValue } from './chart.utils';

export function StatView({
  result,
  source,
  field,
}: {
  result: ExploreValueResult;
  source: ExploreSource;
  field: string;
}) {
  // A lap time reads as m:ss.sss, its own unit.
  const unit = field === 'lap_time' ? '' : unitFor(source, field);
  return (
    <div class="ht-plate flex flex-col gap-2 p-6">
      <p class="ht-readout" data-tone={result.value === null ? 'dim' : undefined}>
        {formatValue(field, result.value)}
        {result.value !== null && unit && <span class="ml-2 text-2xl text-text-muted">{unit}</span>}
      </p>
      <p class="text-xs tracking-widest text-text-muted uppercase">
        {result.samples} {result.samples === 1 ? 'sample' : 'samples'}
      </p>
    </div>
  );
}
