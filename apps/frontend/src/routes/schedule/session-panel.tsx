import type { ScheduleDetail, ScheduleLinkChoice } from '@iracing-engineer/types';
import { useSignal, type Signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog, DANGER_KEY, Field, Modal } from '@/components/dialog';
import { Drawer } from '@/components/drawer';
import type { ScheduleSetup } from '@/models/schedule-setup.model';
import { updatedLabel } from '@/routes/stream-control/overlays.utils';
import { slotTimeText } from './schedule.utils';
import { Panel, Row } from './setup-panels';

// The schedule's session (Docs/Specs/schedule-session-link.md §3): what it is linked to, the team's car, and for the
// owner Link (a drawer of their live sessions, or the next one on race day), Cancel and Unlink. End race's typed
// confirmation is here too, since it freezes what the link recorded.

/** `Sat 08:00`, a race-day window end in the viewer's local time. */
const at = (iso: string) => slotTimeText(iso, 0);

export function SessionPanel({
  setup,
  d,
  linking,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  /** Whether the link drawer is open; the status banner's "Link a session" opens it too. */
  linking: Signal<boolean>;
}) {
  const unlinking = useSignal(false);
  const error = useSignal<string | null>(null);
  const { link } = d;
  const owner = d.can.link;
  const act = async (run: () => Promise<{ ok: boolean; message?: string }>) => {
    const outcome = await run();
    error.value = outcome.ok ? null : (outcome.message ?? null);
  };

  return (
    <Panel
      title="Session"
      action={
        owner &&
        link.state === 'none' && (
          <button type="button" class={KEY} onClick={() => (linking.value = true)}>
            Link
          </button>
        )
      }
    >
      {link.state === 'none' && <p class="m-0 text-sm text-text-muted">Not linked to a session.</p>}
      {link.state === 'armed' && (
        <p class="m-0 text-sm">
          Waiting for {owner ? 'your' : 'the owner’s'} next session
          {link.window && ` between ${at(link.window.from)} and ${at(link.window.to)}`}.
        </p>
      )}
      {link.state === 'linked' && (
        <dl class="m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5">
          <Row label="Session">
            {link.session
              ? `${link.session.track ?? 'Unknown track'} · ${link.session.type ?? 'Session'}`
              : 'Waiting for its data'}
          </Row>
          <Row label="State">{link.session?.running ? 'Running' : 'Not running'}</Row>
          <Row label="Car">
            {link.carIdx === null
              ? 'Looking for your car…'
              : [
                  link.car?.number ? `Car #${link.car.number}` : `Car ${link.carIdx}`,
                  link.car?.team,
                ]
                  .filter(Boolean)
                  .join(' · ')}
          </Row>
        </dl>
      )}
      {owner && link.state === 'armed' && (
        <button type="button" class={KEY} onClick={() => void act(() => setup.unlink())}>
          Cancel
        </button>
      )}
      {owner && link.state === 'linked' && (
        <button type="button" class={KEY} onClick={() => (unlinking.value = true)}>
          Unlink
        </button>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error.value}
        </p>
      )}
      {linking.value && <LinkDrawer setup={setup} d={d} onClose={() => (linking.value = false)} />}
      {unlinking.value && (
        <ConfirmDialog
          title="Unlink the session?"
          confirmLabel="Unlink"
          pendingLabel="Unlinking…"
          onClose={() => (unlinking.value = false)}
          onConfirm={async () => {
            const outcome = await setup.unlink();
            if (outcome.ok) unlinking.value = false;
            return outcome;
          }}
        >
          Members lose access to the session’s data through this schedule. You can link again later.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

/** The owner's live sessions to link to now, and the next session on race day (L1). */
function LinkDrawer({
  setup,
  d,
  onClose,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onClose: () => void;
}) {
  const choices = useSignal<ScheduleLinkChoice[] | null>(null);
  const error = useSignal<string | null>(null);
  const pending = useSignal(false);
  useEffect(() => {
    void setup.linkSessions().then((outcome) => {
      if (outcome.ok) choices.value = outcome.value;
      else error.value = outcome.message;
    });
  }, [setup, choices, error]);
  const now = Date.now();
  const canArm = d.startsAt !== null && d.durationMin !== null;
  const link = async (body: Parameters<ScheduleSetup['link']>[0]) => {
    pending.value = true;
    const outcome = await setup.link(body);
    pending.value = false;
    if (outcome.ok) onClose();
    else error.value = outcome.message;
  };

  return (
    <Drawer title="Link a session" onClose={onClose}>
      <div class="flex flex-col gap-4">
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        <section aria-label="Your live sessions" class="flex flex-col gap-2">
          <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">
            Your live sessions
          </h3>
          {choices.value === null ? (
            !error.value && <p class="m-0 text-sm text-text-muted">Loading…</p>
          ) : choices.value.length === 0 ? (
            <p class="m-0 text-sm text-text-muted">
              None right now. Join the session in iRacing with your client running, or link the next
              one below.
            </p>
          ) : (
            <ul class="m-0 flex list-none flex-col gap-2 p-0">
              {choices.value.map((c) => (
                <li
                  key={c.sessionBase}
                  class="flex items-center gap-2 rounded-theme border border-border p-3 text-sm"
                >
                  <span class="flex-1">
                    {c.track ?? 'Unknown track'} · {c.type ?? 'Session'}
                    {c.startedAt && (
                      <span class="block text-xs text-text-muted">
                        Started {updatedLabel(Date.parse(c.startedAt), now)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    class={KEY}
                    disabled={pending.value}
                    onClick={() => void link({ sessionBase: c.sessionBase })}
                  >
                    Link
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label="Race day" class="flex flex-col gap-2">
          <h3 class="m-0 text-xs font-bold tracking-widest text-text-muted uppercase">Race day</h3>
          {canArm ? (
            <button
              type="button"
              class={KEY}
              disabled={pending.value}
              onClick={() => void link({ next: true })}
            >
              Link to the next session I join on race day
            </button>
          ) : (
            <p class="m-0 text-sm text-text-muted">
              Set the start time and duration first, to link the next session on race day.
            </p>
          )}
          <p class="m-0 text-xs text-text-muted">
            It links the first session your client starts from 6 hours before the race until it
            ends.
          </p>
        </section>
      </div>
    </Drawer>
  );
}

/**
 * End race (L6): it freezes the plan, the assignments and the record of actuals, so the owner types the schedule's
 * name to confirm, and is warned while the session still runs.
 */
export function EndRaceDialog({
  setup,
  d,
  onClose,
}: {
  setup: ScheduleSetup;
  d: ScheduleDetail;
  onClose: () => void;
}) {
  const typed = useSignal('');
  const pending = useSignal(false);
  const error = useSignal<string | null>(null);
  const matches = typed.value.trim() === d.name;
  return (
    <Modal title="End the race?" onClose={onClose}>
      <form
        class="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!matches || pending.value) return;
          pending.value = true;
          const outcome = await setup.endRace(typed.value);
          pending.value = false;
          if (outcome.ok) onClose();
          else error.value = outcome.message;
        }}
      >
        <p class="m-0 text-sm">
          The plan, the assignments and the record of actuals freeze. Nothing can be corrected
          afterwards, and ending cannot be undone.
        </p>
        {d.link.session?.running && (
          <p class="m-0 text-sm text-warning-500">The session is still running.</p>
        )}
        <Field label={`Type ${d.name} to confirm`}>
          <input
            class={INPUT}
            value={typed.value}
            autocomplete="off"
            onInput={(e) => (typed.value = e.currentTarget.value)}
          />
        </Field>
        {error.value && (
          <p role="alert" class="m-0 text-sm text-danger-500">
            {error.value}
          </p>
        )}
        <div class="flex justify-end gap-2">
          <button type="button" class={KEY} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class={DANGER_KEY} disabled={!matches || pending.value}>
            {pending.value ? 'Ending…' : 'End race'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
