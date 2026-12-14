import type { DashboardDTO } from '@iracing-engineer/types';
import type { ComponentChildren } from 'preact';
import { StatusTag } from '@/components/layout/status-tags';
import { liveState } from '@/dashboard/status';
import { cn } from '@/utilities/cn';

const LIVE_LABEL = { on: 'Live', alert: 'Stale', off: 'Idle' } as const;

/** Home's sub-header: which session this is and whether it is live. */
export function SessionStrip({ dashboard }: { dashboard: DashboardDTO }) {
  const { session } = dashboard;
  const live = liveState(dashboard);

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
        <span class="text-sm text-text-muted">No session</span>
      )}
      <StatusTag state={live}>{LIVE_LABEL[live]}</StatusTag>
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
