import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';
import { ApiError, UnauthorizedError } from '@/services/api';
import { joinSchedule } from '@/services/schedules.service';
import { forgetJoin, rememberJoin } from './join-resume';
import { schedulePath } from './schedule.utils';

// Opening a schedule's link joins it (SU13; Docs/Specs/schedule-core.md §3, Join).

/** What a failed join says. */
export function joinError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'not_found') {
      return "This link doesn't open a schedule. Ask the schedule's owner to send it again.";
    }
    if (error.serverMessage) return error.serverMessage;
  }
  return "Couldn't reach the server. Reload to try again.";
}

export function JoinPage({ join = joinSchedule }: { join?: typeof joinSchedule }) {
  const { params } = useRoute();
  const { route } = useLocation();
  const token = params.token ?? '';
  const failed = useSignal<string | null>(null);

  useEffect(() => {
    // Saved before the call: a 401 leaves this page for sign-in, and the app resumes the join on its return.
    rememberJoin(token);
    let current = true;
    join(token).then(
      ({ id }) => {
        forgetJoin();
        if (current) route(schedulePath(id), true);
      },
      (error: unknown) => {
        if (error instanceof UnauthorizedError) return;
        forgetJoin();
        if (current) failed.value = joinError(error);
      },
    );
    return () => {
      current = false;
    };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps -- one join per token; join and route are fixed

  return (
    <AppLayout>
      <section class="ht-plate mx-auto flex max-w-xl flex-col gap-3 p-4">
        <h1 class="ht-plate-title m-0">Join a schedule</h1>
        {failed.value ? (
          <>
            <p role="alert" class="m-0 text-sm text-danger-500">
              {failed.value}
            </p>
            <a class="text-sm" href="/schedule">
              Go to your schedules
            </a>
          </>
        ) : (
          <p class="m-0 text-sm text-text-muted">Joining…</p>
        )}
      </section>
    </AppLayout>
  );
}
