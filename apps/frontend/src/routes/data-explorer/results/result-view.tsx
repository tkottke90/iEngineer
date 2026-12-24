import type { ExploreResult } from '@iracing-engineer/types';
import type { ExploreModel } from '@/models/explore-query.model';
import { BarsView } from './bars-view';
import { LinesView, type PickLabels } from './lines-view';
import { ResultFooter } from './result-footer';
import { StatView } from './stat-view';
import { TableView } from './table-view';
import type { FlagsMode, GapsMode, LineWidth, YRange } from '../explore-query.utils';

const isEmpty = (result: ExploreResult) =>
  (result.shape === 'rows' && result.rows.length === 0) ||
  (result.shape === 'series' && result.series.every((s) => s.points.every((p) => p.y === null)));

/** The last result in the chosen view, with what was cut underneath. */
export function ResultView({
  model,
  flags = 'hide',
  gaps,
  lineWidth,
  yRange,
  pickLabels,
}: {
  model: ExploreModel;
  flags?: FlagsMode;
  gaps?: GapsMode;
  lineWidth?: LineWidth;
  yRange?: YRange | null;
  pickLabels?: PickLabels;
}) {
  const result = model.result.value;
  const ran = model.ran.value;
  if (!result || !ran) return null;
  const view = model.view.value;
  const maxPoints = model.catalogue.value?.limits.maxPoints ?? 0;

  let body;
  if (isEmpty(result)) body = <p class="text-sm text-text-muted">No data</p>;
  else if (result.shape === 'value')
    body = <StatView result={result} source={ran.source} field={ran.field} />;
  else if (result.shape === 'rows') {
    body =
      view === 'bars' ? (
        <BarsView result={result} field={ran.field} />
      ) : (
        <TableView result={result} source={ran.source} field={ran.field} />
      );
  } else
    body = (
      <LinesView
        result={result}
        field={ran.field}
        axis={ran.axis ?? 'lap'}
        flags={flags}
        gaps={gaps}
        lineWidth={lineWidth}
        yRange={yRange}
        pickLabels={pickLabels}
      />
    );

  return (
    <section aria-label="Result" class="flex flex-col gap-3">
      {body}
      <ResultFooter result={result} maxPoints={maxPoints} />
    </section>
  );
}
