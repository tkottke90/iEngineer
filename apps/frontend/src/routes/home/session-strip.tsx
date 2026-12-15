import { useComputed, type ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { LiveTag } from '@/components/layout/status-tags';
import type { DashboardSnapshot } from '@/models/live-state.model';
import { cn } from '@/utilities/cn';

/** Home's sub-header: which session this is and whether it is live. */
export function SessionStrip({ snapshot }: { snapshot: ReadonlySignal<DashboardSnapshot> }) {
  const session = useComputed(() => snapshot.value.data?.session ?? null);
  const hasSession = useComputed(() => session.value !== null);
  const track = useComputed(() => session.value?.trackName ?? '');
  const type = useComputed(() => session.value?.sessionType ?? '');
  const car = useComputed(() => session.value?.carName ?? '');
  const empty = useComputed(() => (snapshot.value.data ? 'No session' : 'No data yet'));

  return (
    <div class="flex justify-between w-full">
      {hasSession.value ? (
        <div class="flex gap-4">
          <Field label="Track">{track}</Field>
          <Field label="Session">{type}</Field>
          <Field label="Car" class="hidden md:flex">
            {car}
          </Field>
        </div>
      ) : (
        <span class="text-sm text-text-muted">{empty}</span>
      )}
      {/* Without a fresh snapshot, the tag says why rather than showing the last live state as current. */}
      <LiveTag dashboard={snapshot} />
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
