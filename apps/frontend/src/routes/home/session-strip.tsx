import type { ComponentChildren } from 'preact';
import { StatusTag } from '@/components/layout/status-tags';
import { connectionState, liveState } from '@/dashboard/status';
import type { DashboardSnapshot } from '@/models/dashboard.model';
import { cn } from '@/utilities/cn';

const LIVE_LABEL = { on: 'Live', alert: 'Stale', off: 'Idle' } as const;

/** Home's sub-header: which session this is and whether it is live. */
export function SessionStrip({ snapshot }: { snapshot: DashboardSnapshot }) {
  const session = snapshot.dashboard?.session ?? null;
  // Without a fresh snapshot, say why rather than showing the last live state as current.
  const connection = connectionState(snapshot);
  const live = snapshot.dashboard ? liveState(snapshot.dashboard) : 'off';
  const tag = connection ?? { state: live, label: LIVE_LABEL[live] };

  return (
    <div class="flex justify-between w-full">
      {session ? (
        <div class="flex gap-4">
          <Field label="Track">{session.trackName}</Field>
          <Field label="Session">{session.sessionType}</Field>
          <Field label="Car" class="hidden md:flex">
            {session.carName}
          </Field>
        </div>
      ) : (
        <span class="text-sm text-text-muted">{snapshot.dashboard ? 'No session' : 'No data yet'}</span>
      )}
      <StatusTag state={tag.state}>{tag.label}</StatusTag>
    </div>
  );
}

function Field({ label, children, class: className }: { label: string; children: ComponentChildren; class?: string }) {
  return (
    <span class={cn('flex min-w-0 flex-col gap-0.5 text-sm', className)}>
      <span class="text-[0.6875rem] font-semibold tracking-widest text-text-muted uppercase">
        {label}
      </span>
      <span class="truncate">{children}</span>
    </span>
  );
}
