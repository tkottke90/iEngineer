import { HAND_SET_STATUSES, type ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { KEY } from '@/components/camera/camera-controls';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import { AvailabilityGrid } from './availability-grid';
import { MyPreferences } from './my-preferences';
import { STATUS_BANNERS, STATUS_LABELS, statusState } from './schedule.utils';
import { HistoryPanel } from './history-panel';
import { OverwriteNotices } from './notices';
import { ScheduleActions } from './schedule-actions';
import { ScheduleLayout, type Crumb } from './schedule-layout';
import { RosterPanel, RulesPanel, SetupPanel, SharePanel } from './setup-panels';
import { SignupList } from './signup-list';
import { TeamPanels } from './team-panels';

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
      <div class="mx-auto flex w-full max-w-7xl flex-col gap-4">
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
  return (
    <>
      <Banner d={d} run={(status) => run(() => setup.setStatus(status))} />
      <OverwriteNotices setup={setup} />
      {actionError && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {actionError}
        </p>
      )}
      <div class="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)_22rem]">
        <div class="flex flex-col gap-4">
          <SetupPanel setup={setup} d={d} />
          <SharePanel d={d} />
          <RosterPanel setup={setup} d={d} />
        </div>
        <SignupList setup={setup} d={d} />
        <div class="flex flex-col gap-4">
          <AvailabilityGrid setup={setup} d={d} />
          {setup.check.value && <MyPreferences setup={setup} d={d} check={setup.check.value} />}
          <TeamPanels setup={setup} d={d} />
          <RulesPanel setup={setup} d={d} />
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
  const others = d.can.copy || d.can.delete;
  if (!d.can.setStatus && !others) return null;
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
        </div>
      )}
      {d.can.setStatus && others && <span aria-hidden="true" class="h-5 w-px bg-border" />}
      {others && <ScheduleActions setup={setup} d={d} onError={onError} />}
    </>
  );
}

function Banner({
  d,
  run,
}: {
  d: ScheduleDetail;
  run: (status: (typeof HAND_SET_STATUSES)[number]) => void;
}) {
  const banner = STATUS_BANNERS[d.status];
  return (
    <div
      role="status"
      class="flex flex-wrap items-center gap-3 rounded-theme border border-border bg-surface p-3"
    >
      <p class="m-0 flex-1 text-sm">
        <strong>{banner.title}</strong> <span class="text-text-muted">{banner.body}</span>
      </p>
      {banner.next && d.can.setStatus && (
        <button type="button" class={KEY} onClick={() => run(banner.next!.status)}>
          {banner.next.label}
        </button>
      )}
    </div>
  );
}
