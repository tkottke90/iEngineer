import type { ScheduleDetail } from '@iracing-engineer/types';
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { useRoute } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';
import { scheduleError } from '@/models/schedule-list.model';
import { getSchedule } from '@/services/schedules.service';
import { STATUS_LABELS, statusState } from './schedule.utils';

// A schedule's page. For now it shows what the schedule is and who has joined; the setup page replaces it
// (Docs/Specs/schedule-core.md §3, Setup).

export function SetupPage({ load = getSchedule }: { load?: typeof getSchedule }) {
  const { params } = useRoute();
  const id = Number(params.id);
  const detail = useSignal<ScheduleDetail | null>(null);
  const error = useSignal<string | null>(null);

  useEffect(() => {
    let current = true;
    load(id).then(
      (d) => {
        if (current) detail.value = d;
      },
      (e: unknown) => {
        if (current) error.value = scheduleError(e);
      },
    );
    return () => {
      current = false;
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- one read per schedule; load is fixed

  const d = detail.value;
  return (
    <AppLayout>
      <section class="ht-plate mx-auto flex max-w-3xl flex-col gap-3 p-4">
        <a class="text-sm" href="/schedule">
          ← Schedules
        </a>
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        {d && (
          <>
            <h1 class="m-0 text-xl font-bold">{d.name}</h1>
            <span class="ht-tag" data-state={statusState(d.status)}>
              {STATUS_LABELS[d.status]}
            </span>
            <ul aria-label="Roster" class="m-0 flex list-none flex-wrap gap-1 p-0">
              {d.members.map((m) => (
                <li
                  key={m.userId}
                  class="rounded-theme px-2 py-0.5 text-xs font-bold text-black"
                  style={{ background: m.colour }}
                >
                  {m.name}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </AppLayout>
  );
}
