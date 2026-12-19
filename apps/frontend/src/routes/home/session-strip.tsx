import { useComputed, type ReadonlySignal } from '@preact/signals';
import { LabelledValue } from '@/components/layout/labelled-value';
import { LiveTag } from '@/components/layout/status-tags';
import type { DashboardSnapshot } from '@/models/live-state.model';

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
          <LabelledValue label="Track">{track}</LabelledValue>
          <LabelledValue label="Session">{type}</LabelledValue>
          <LabelledValue label="Car" class="hidden md:flex">
            {car}
          </LabelledValue>
        </div>
      ) : (
        <span class="text-sm text-text-muted">{empty}</span>
      )}
      {/* Without a fresh snapshot, the tag says why rather than showing the last live state as current. */}
      <LiveTag dashboard={snapshot} />
    </div>
  );
}
