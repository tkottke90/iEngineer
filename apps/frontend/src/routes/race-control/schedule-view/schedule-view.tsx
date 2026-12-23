import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import { WaysToAdjust } from '@/models/ways-to-adjust.model';
import { HistoryPanel } from '@/routes/schedule/history-panel';
import { RacePanel } from '@/routes/schedule/race-panel';
import { schedulePath } from '@/routes/schedule/schedule.utils';
import { Panel } from '@/routes/schedule/setup-panels';
import { AppliedAdjustNotice } from './applied-notice';
import { IncidentCard } from './incident-card';
import { NowNext } from './now-next';
import { PlanBars } from './plan-bars';
import { RaceStrip } from './race-strip';
import { barsOf, previewRowsOf, shownIncident } from './schedule-view.utils';
import { SlotList } from './slot-list';
import { TeamTotals } from './team-totals';
import { WaysToAdjustPanel } from './ways-to-adjust';
import { YourDuties } from './your-duties';

// Race Control's Schedule view (Docs/Specs/schedule-live-view.md): the picked Live schedule as it runs. It only
// watches; each slot links to the schedule's page for its actions. The schedule model is the setup page's, so the
// forecast and the actuals arrive on the same pushes; the clocks tick on the page's own timer between them.

export function ScheduleView({
  scheduleId,
  setupFor = (id) => new ScheduleSetup(id),
  adjustFor = (setup) => new WaysToAdjust(setup),
  clock = Date.now,
}: {
  /** The Live schedule Race Control shows (L7); null when the viewer has none. */
  scheduleId: number | null;
  setupFor?: (id: number) => ScheduleSetup;
  adjustFor?: (setup: ScheduleSetup) => WaysToAdjust;
  clock?: () => number;
}) {
  // Built per schedule: picking another one stops watching the first.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const setup = useMemo(() => (scheduleId === null ? null : setupFor(scheduleId)), [scheduleId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const adjust = useMemo(() => (setup ? adjustFor(setup) : null), [setup]);
  useEffect(() => void setup?.load(), [setup]);
  useEffect(() => setup?.watch(), [setup]);
  const now = useSignal(clock());
  useEffect(() => {
    const timer = setInterval(() => (now.value = clock()), 1000);
    return () => clearInterval(timer);
  }, [now, clock]);

  if (!setup) {
    return (
      <section aria-label="Schedule" class="ht-plate flex flex-col gap-2 p-4 text-sm">
        <p class="m-0">No Live schedule.</p>
        <a class="text-brand-500" href="/schedule">
          Your schedules
        </a>
      </section>
    );
  }
  const d = setup.detail.value;
  if (setup.status.value === 'error' && !d) {
    return (
      <section aria-label="Schedule" class="ht-plate flex flex-col items-start gap-2 p-4 text-sm">
        <p role="alert" class="m-0 text-danger-500">
          {setup.error.value}
        </p>
        <button type="button" class={KEY} onClick={() => void setup.load()}>
          Retry
        </button>
      </section>
    );
  }
  if (!d || !adjust) return <p class="m-0 text-sm text-text-muted">Loading the schedule…</p>;

  const forecast = setup.forecast.value;
  const actuals = setup.actuals.value;
  // While a way to adjust is previewed, the bars' plan row, the slots, the laps and the warnings are its (A13).
  const preview = adjust.previewing.value;
  const warnings = preview ? preview.effects.warnings : (setup.check.value?.warnings ?? []);
  // Its slots as the forecast's rows: the bars' forecast row and the slot list are the way's (Docs/Specs/schedule-incident-panel.md §10).
  const previewRows = preview && forecast ? previewRowsOf(preview, d, forecast) : null;
  // The incident takes Now and Next's place, so Plan vs forecast stays where it is (Docs/Specs/schedule-incident-layout.md).
  const incident = shownIncident(actuals, forecast);
  const t = now.value;
  return (
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="ht-plate-title m-0">{d.name}</h2>
        <a class="text-sm text-brand-500" href={schedulePath(d.id)}>
          Schedule page
        </a>
      </div>
      <RaceStrip d={d} forecast={forecast} stale={setup.forecastStale.value} now={t} />
      <AppliedAdjustNotice adjust={adjust} />
      <div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div class="flex min-w-0 flex-col gap-4">
          {incident && actuals && forecast ? (
            <IncidentCard inc={incident} actuals={actuals} forecast={forecast} d={d} />
          ) : (
            <NowNext d={d} forecast={forecast} actuals={actuals} now={t} />
          )}
          {!forecast ? (
            <Panel title="Plan vs forecast">
              <p class="m-0 text-sm text-text-muted">No forecast yet.</p>
            </Panel>
          ) : (
            <>
              <PlanBars
                d={d}
                bars={barsOf({
                  d,
                  positions: setup.positions.value,
                  forecast,
                  incidents: actuals?.incidents ?? [],
                  warnings: setup.check.value?.warnings ?? [],
                  preview:
                    preview && previewRows
                      ? {
                          slots: previewRows,
                          positions: preview.positions,
                          warnings: preview.effects.warnings,
                        }
                      : undefined,
                  nowMs: t,
                })}
                forecastLabel={preview ? 'Preview' : 'Forecast'}
                note={preview ? `Previewing: ${preview.title}` : undefined}
              />
              <WaysToAdjustPanel adjust={adjust} d={d} />
              <SlotList
                d={d}
                rows={previewRows ?? forecast.slots}
                actuals={actuals}
                warnings={warnings}
                title={preview ? `Slots · previewing ${preview.title}` : 'Slots'}
                setup={setup}
                editable={d.can.setPosition && !preview}
              />
            </>
          )}
        </div>
        <div class="flex min-w-0 flex-col gap-4">
          <YourDuties d={d} forecast={forecast} warnings={warnings} now={t} />
          <TeamTotals
            forecast={forecast}
            after={
              preview
                ? new Map(preview.effects.laps.drivers.map((x) => [x.userId, x.after]))
                : undefined
            }
          />
          {/* The setup page's own panels (Docs/Specs/schedule-phone.md §1): Undo, and a stop's kind. */}
          <HistoryPanel setup={setup} d={d} />
          {actuals && (
            <RacePanel actuals={actuals} corrections={d.can.setPosition ? setup : undefined} />
          )}
        </div>
      </div>
    </div>
  );
}
