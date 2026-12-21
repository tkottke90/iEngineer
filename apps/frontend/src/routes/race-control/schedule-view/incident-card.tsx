import type { ScheduleActuals, ScheduleForecast } from '@iracing-engineer/types';
import { Panel } from '@/routes/schedule/setup-panels';
import { incidentView, shownIncident } from './schedule-view.utils';

// The incident (Docs/Specs/schedule-adjust-view.md §2.2, A6c, A7): while it runs, whatever its cost, and while the
// schedule is still off plan after it. Its cost is as of the last push; it does not count on the page's clock.

export function IncidentCard({
  actuals,
  forecast,
}: {
  actuals: ScheduleActuals | null;
  forecast: ScheduleForecast | null;
}) {
  const inc = shownIncident(actuals, forecast);
  if (!inc || !actuals || !forecast) return null;
  const v = incidentView(inc, actuals, forecast.plan);
  const over = v.ratio >= 1;
  return (
    <Panel title="Incident">
      <p class="m-0 text-sm font-bold">{v.title}</p>
      <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {v.rows.map((r) => (
          <>
            <dt key={`${r.label}:t`} class="text-text-muted">
              {r.label}
            </dt>
            <dd key={`${r.label}:d`} class="m-0">
              {r.value}
            </dd>
          </>
        ))}
      </dl>
      <div class="flex flex-col gap-1 text-sm">
        <span>
          Cost so far <strong>{v.cost}</strong>
          {v.offSince && <span class="text-text-muted">. {v.offSince}.</span>}
        </span>
        <div
          role="meter"
          aria-label="Cost against the threshold"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(Math.min(v.ratio, 1) * 100)}
          class="h-2 w-full overflow-hidden rounded-theme-sm bg-border"
        >
          <div
            class={`h-full ${over ? 'bg-danger-500' : 'bg-warning-500'}`}
            style={{ width: `${Math.round(Math.min(v.ratio, 1) * 100)}%` }}
          />
        </div>
        {v.lapsLost && <span>{v.lapsLost}</span>}
        {v.slack && <span class="text-text-muted">{v.slack}</span>}
      </div>
    </Panel>
  );
}
