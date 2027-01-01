import {
  HAND_SET_STATUSES,
  type ScheduleActuals,
  type ScheduleDetail,
  type ScheduleForecast,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { DANGER_KEY } from '@/components/dialog';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import { driftText } from '@/routes/race-control/schedule-view/schedule-view.utils';
import { socket } from '@/services/socket';
import { AlertsNotice } from './alerts-notice';
import { MySettingsPanel } from './my-settings-panel';
import { RacePanel } from './race-panel';
import { STATUS_BANNERS, STATUS_LABELS, statusState } from './schedule.utils';
import { HistoryPanel } from './history-panel';
import { AppliedNotice, OverwriteNotices } from './notices';
import { ScheduleActions } from './schedule-actions';
import { ScheduleLayout, type Crumb } from './schedule-layout';
import { EndRaceDialog, SessionPanel } from './session-panel';
import { SetupPanel, SharePanel } from './setup-panels';
import { SignupList } from './signup-list';
import { TeamPanels, WarningsPanel } from './team-panels';

// A schedule's page (Docs/Specs/schedule-core.md §3, schedule-signup.md §4; mockup schedule-setup.html): the layout.
// The breadcrumb, status and page actions are in the sub-header (schedule-layout.tsx, schedule-sub-header.md); the
// panels are in setup-panels.tsx, signup-list.tsx and team-panels.tsx.

const LIST: Crumb = { label: 'Schedules', href: '/schedule' };

export function SetupPage({ setup: given }: { setup?: ScheduleSetup }) {
  const { params } = useRoute();
  const id = Number(params.id);
  const setup = useMemo(() => given ?? new ScheduleSetup(id), [given, id]);
  useEffect(() => void setup.load(), [setup]);
  // Changes made elsewhere arrive without a reload (M2).
  useEffect(() => setup.watch(), [setup]);
  const detail = setup.detail.value;
  // What a page action could not do, shown above the panels.
  const actionError = useSignal<string | null>(null);
  const run = async (action: () => Promise<{ ok: boolean; message?: string }>) => {
    const outcome = await action();
    actionError.value = outcome.ok ? null : (outcome.message ?? null);
  };

  return (
    <ScheduleLayout
      crumbs={detail ? [LIST, { label: detail.name }] : [LIST]}
      tag={
        detail
          ? { label: STATUS_LABELS[detail.status], state: statusState(detail.status) }
          : undefined
      }
      actions={
        detail && (
          <PageActions
            setup={setup}
            d={detail}
            run={run}
            onError={(message) => (actionError.value = message)}
          />
        )
      }
    >
      <div class="mx-auto flex w-full flex-col gap-4">
        {setup.status.value === 'error' && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {setup.error.value}
          </p>
        )}
        {detail ? (
          <Setup setup={setup} d={detail} run={run} actionError={actionError.value} />
        ) : (
          setup.status.value === 'loading' && <p class="m-0 text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </ScheduleLayout>
  );
}

type Run = (action: () => Promise<{ ok: boolean; message?: string }>) => Promise<void>;

function Setup({
  setup,
  d,
  run,
  actionError,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  run: Run;
  actionError: string | null;
}) {
  // The link drawer, opened from the Session panel or the banner's "Link a session".
  const linking = useSignal(false);
  return (
    <>
      <Banner
        d={d}
        actuals={setup.actuals.value}
        forecast={setup.forecast.value}
        run={(status) => run(() => setup.setStatus(status))}
        onLink={() => (linking.value = true)}
        onGoLive={() => void run(() => setup.goLive())}
      />
      <AlertsNotice setup={setup} />
      <AppliedNotice setup={setup} id={d.id} />
      <OverwriteNotices setup={setup} />
      {actionError && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {actionError}
        </p>
      )}
      <div class="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)_27rem]">
        <div class="flex flex-col gap-4">
          <SetupPanel setup={setup} d={d} />
          <SessionPanel setup={setup} d={d} linking={linking} />
          <SharePanel d={d} />
          {setup.check.value && <WarningsPanel d={d} check={setup.check.value} />}
        </div>
        <SignupList setup={setup} d={d} />
        <div class="flex flex-col gap-4">
          {setup.actuals.value?.session && (
            <RacePanel
              actuals={setup.actuals.value}
              // Any member, until the race is completed (Docs/Specs/schedule-corrections.md §3).
              corrections={d.can.setPosition ? setup : undefined}
            />
          )}
          {setup.check.value && <MySettingsPanel setup={setup} d={d} check={setup.check.value} />}
          <TeamPanels setup={setup} d={d} />
          <HistoryPanel setup={setup} d={d} />
        </div>
      </div>
    </>
  );
}

/** The sub-header's actions: the owner's status buttons, then Copy and Delete. */
function PageActions({
  setup,
  d,
  run,
  onError,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  run: Run;
  onError: (message: string) => void;
}) {
  const ending = useSignal(false);
  const others = d.can.copy || d.can.delete;
  const goLive = d.can.goLive && d.link.state === 'linked';
  const lifecycle = d.can.setStatus || d.can.endRace;
  if (!lifecycle && !others) return null;
  return (
    <>
      {d.can.setStatus && (
        <div role="group" aria-label="Status" class="flex flex-wrap gap-2">
          {HAND_SET_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              class={KEY}
              aria-pressed={d.status === status}
              onClick={() => void run(() => setup.setStatus(status))}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
          {goLive && (
            <button type="button" class={KEY} onClick={() => void run(() => setup.goLive())}>
              Go Live
            </button>
          )}
        </div>
      )}
      {d.can.endRace && (
        <button type="button" class={DANGER_KEY} onClick={() => (ending.value = true)}>
          End race
        </button>
      )}
      {lifecycle && others && <span aria-hidden="true" class="h-5 w-px bg-border" />}
      {others && <ScheduleActions setup={setup} d={d} onError={onError} />}
      {ending.value && <EndRaceDialog setup={setup} d={d} onClose={() => (ending.value = false)} />}
    </>
  );
}

function Banner({
  d,
  actuals,
  forecast,
  run,
  onLink,
  onGoLive,
}: {
  d: ScheduleDetail;
  actuals: ScheduleActuals | null;
  forecast: ScheduleForecast | null;
  run: (status: (typeof HAND_SET_STATUSES)[number]) => void;
  onLink: () => void;
  onGoLive: () => void;
}) {
  const banner = STATUS_BANNERS[d.status];
  // Once signup is final the next step is the race: link its session, then go live (L5).
  if (d.status === 'final' && d.can.link) {
    const linked = d.link.state === 'linked';
    return (
      <BannerBox title={banner.title} body={banner.body}>
        {(linked || d.link.state === 'none') && (
          <button type="button" class={KEY} onClick={linked ? onGoLive : onLink}>
            {linked ? 'Go Live' : 'Link a session'}
          </button>
        )}
      </BannerBox>
    );
  }
  // While the race session is live, who is in the car (T2), and the way to the live view.
  if (d.status === 'live') {
    // Off plan (A6): say so, and where the ways to adjust are (Docs/Specs/schedule-adjust-view.md §2.5).
    if (forecast?.plan.state === 'off') {
      const drift = driftText(forecast.plan.driftMin);
      return (
        <BannerBox
          title="Off plan."
          body={`${drift ? `${drift}. ` : ''}Ways to adjust are in the live view.`}
        >
          <OpenLiveView id={d.id} />
        </BannerBox>
      );
    }
    const driver = actuals?.currentDriver;
    const running = actuals?.periods.find((p) => p.running);
    const body = !driver
      ? banner.body
      : driver === 'unconfirmed'
        ? 'Driver unconfirmed.'
        : `On track: ${driver.name}${running ? ` (stint ${running.slotNo})` : ''}.`;
    return (
      <BannerBox title={banner.title} body={body}>
        <OpenLiveView id={d.id} />
      </BannerBox>
    );
  }
  return (
    <BannerBox title={banner.title} body={banner.body}>
      {banner.next && d.can.setStatus && (
        <button type="button" class={KEY} onClick={() => run(banner.next!.status)}>
          {banner.next.label}
        </button>
      )}
    </BannerBox>
  );
}

/** Race Control's Schedule view on this schedule (Docs/Specs/schedule-live-view.md §1). */
function OpenLiveView({ id }: { id: number }) {
  const { route } = useLocation();
  return (
    <button
      type="button"
      class={KEY}
      onClick={() => {
        socket.pickSchedule(id);
        route('/race-control?view=schedule');
      }}
    >
      Open live view
    </button>
  );
}

function BannerBox({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ComponentChildren;
}) {
  return (
    <div
      role="status"
      class="flex flex-wrap items-center gap-3 rounded-theme border border-border bg-surface p-3"
    >
      <p class="m-0 flex-1 text-sm">
        <strong>{title}</strong> <span class="text-text-muted">{body}</span>
      </p>
      {children}
    </div>
  );
}
