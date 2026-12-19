import {
  HAND_SET_STATUSES,
  SCHEDULE_LIMITS as L,
  type ScheduleDetail,
} from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { AppLayout } from '@/components/layout/app-layout';
import { ScheduleSetup } from '@/models/schedule-setup.model';
import { AvailabilityGrid } from './availability-grid';
import { MyPreferences } from './my-preferences';
import { STATUS_BANNERS, STATUS_LABELS, statusState } from './schedule.utils';
import { HistoryPanel } from './history-panel';
import { OverwriteNotices } from './notices';
import { OwnerPanel, RosterPanel, RulesPanel, SetupPanel, SharePanel } from './setup-panels';
import { SignupList } from './signup-list';
import { TeamPanels } from './team-panels';

// A schedule's page (Docs/Specs/schedule-core.md §3, schedule-signup.md §4; mockup schedule-setup.html): the layout.
// The panels are in setup-panels.tsx, signup-list.tsx and team-panels.tsx.

export function SetupPage({ setup: given }: { setup?: ScheduleSetup }) {
  const { params } = useRoute();
  const id = Number(params.id);
  const setup = useMemo(() => given ?? new ScheduleSetup(id), [given, id]);
  useEffect(() => void setup.load(), [setup]);
  // Changes made elsewhere arrive without a reload (M2).
  useEffect(() => setup.watch(), [setup]);
  const detail = setup.detail.value;

  return (
    <AppLayout>
      <div class="mx-auto flex w-full max-w-7xl flex-col gap-4">
        <a class="text-sm" href="/schedule">
          ← Schedules
        </a>
        {setup.status.value === 'error' && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {setup.error.value}
          </p>
        )}
        {detail ? (
          <Setup setup={setup} d={detail} />
        ) : (
          setup.status.value === 'loading' && <p class="m-0 text-sm text-text-muted">Loading…</p>
        )}
      </div>
    </AppLayout>
  );
}

function Setup({ setup, d }: { setup: ScheduleSetup; d: ScheduleDetail }) {
  const actionError = useSignal<string | null>(null);
  const run = async (action: () => Promise<{ ok: boolean; message?: string }>) => {
    const outcome = await action();
    actionError.value = outcome.ok ? null : (outcome.message ?? null);
  };

  return (
    <>
      <Header setup={setup} d={d} run={run} />
      <Banner d={d} run={(status) => run(() => setup.setStatus(status))} />
      <OverwriteNotices setup={setup} />
      {actionError.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {actionError.value}
        </p>
      )}
      <div class="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)_22rem]">
        <div class="flex flex-col gap-4">
          <SetupPanel setup={setup} d={d} />
          <RosterPanel setup={setup} d={d} />
        </div>
        <SignupList setup={setup} d={d} />
        <div class="flex flex-col gap-4">
          <AvailabilityGrid setup={setup} d={d} />
          {setup.check.value && <MyPreferences setup={setup} d={d} check={setup.check.value} />}
          <TeamPanels setup={setup} d={d} />
          <SharePanel d={d} />
          <RulesPanel setup={setup} d={d} />
          <HistoryPanel setup={setup} d={d} />
          {(d.can.copy || d.can.delete) && <OwnerPanel setup={setup} d={d} />}
        </div>
      </div>
    </>
  );
}

function Header({
  setup,
  d,
  run,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  run: (action: () => Promise<{ ok: boolean; message?: string }>) => Promise<void>;
}) {
  const failures = setup.failures.value.name ?? 0;
  return (
    <section class="ht-plate flex flex-wrap items-center gap-3 p-4">
      {setup.editable.value ? (
        <input
          key={`${d.name}:${failures}`}
          class={`${INPUT} max-w-xl text-lg font-bold`}
          aria-label="Schedule name"
          defaultValue={d.name}
          maxLength={L.nameLength}
          onChange={(e) => {
            const name = e.currentTarget.value.trim();
            if (name === '') e.currentTarget.value = d.name;
            else if (name !== d.name) void setup.save({ name });
          }}
        />
      ) : (
        <h1 class="m-0 text-xl font-bold">{d.name}</h1>
      )}
      <span class="ht-tag" data-state={statusState(d.status)}>
        {STATUS_LABELS[d.status]}
      </span>
      <span class="flex-1" />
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
      {setup.fieldErrors.value.name && (
        <p role="alert" class="m-0 w-full text-xs text-danger-500">
          {setup.fieldErrors.value.name}
        </p>
      )}
    </section>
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
