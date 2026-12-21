import type { PlanWarning, ScheduleDetail, ScheduleForecast } from '@iracing-engineer/types';
import { Panel } from '@/routes/schedule/setup-panels';
import { clock, warningText } from '@/routes/schedule/schedule.utils';
import { countdownText } from './schedule-view.utils';

// A member's own duties (Docs/Specs/schedule-live-view.md §2.5, M4, F2): their next drive and spot, their laps against
// the fair share, and what the plan breaks for them. Only for a member on the roster.

export function YourDuties({
  d,
  forecast,
  warnings: all,
  now,
}: {
  d: ScheduleDetail;
  forecast: ScheduleForecast | null;
  /** The plan's warnings, or a previewed way to adjust's. */
  warnings: readonly PlanWarning[];
  now: number;
}) {
  const me = d.members.find((m) => m.userId === d.you);
  if (!me) return null;
  const next = forecast?.members.find((m) => m.userId === d.you);
  const laps = forecast?.fairShare.drivers.find((x) => x.userId === d.you);
  const fair = forecast?.fairShare.value ?? null;
  const warnings = all.filter((w) => w.userId === d.you);
  const when = (iso: string | null | undefined) =>
    iso ? `${clock(iso)} · ${countdownText(iso, now)}` : 'None ahead';

  return (
    <Panel title="You">
      <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt class="text-text-muted">Next drive</dt>
        <dd class="m-0">{when(next?.nextDrive)}</dd>
        <dt class="text-text-muted">Next spot</dt>
        <dd class="m-0">{when(next?.nextSpot)}</dd>
        {laps && (
          <>
            <dt class="text-text-muted">Laps</dt>
            <dd class="m-0">
              {laps.lapsNow} done · {laps.projected} projected
              {fair !== null && !laps.optedOut && <> of a fair share of {fair}</>}
              {forecast?.fairShare.standIn && (
                <span class="text-text-muted"> (the roster stands in for the drivers)</span>
              )}
            </dd>
          </>
        )}
      </dl>
      {laps?.warning && (
        <p class="m-0 text-sm text-warning-500">⚠ Below the fair share at this rate.</p>
      )}
      {warnings.length === 0 ? (
        <p class="m-0 text-sm text-text-muted">No warnings for you.</p>
      ) : (
        <ul aria-label="Your warnings" class="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {warnings.map((w) => (
            <li key={`${w.rule}:${w.slots.join(',')}`} class="text-danger-500">
              ⚠ {warningText(w, me.name, d)}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
