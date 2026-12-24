import type { HeldRepairView, LiveScope } from '@iracing-engineer/types';
import { useSignal, type ReadonlySignal } from '@preact/signals';
import { useRepairClear } from '@/services/repair-clear.service';
import { useCurrentUser } from '@/services/user.service';
import { formatRepair } from './pit-plan.utils';

const KEY = 'ht-navkey cursor-pointer px-2.5 py-1 text-xs';

/**
 * A spotter's way to clear the repair time the server is holding for the car, with a question first: the clear is a race
 * event with their name on it (Docs/Specs/hold-repair-time.md §3). Shown only while a repair time is held and a user is
 * signed in; whether this is their car is the server's to say, and its answer is shown.
 */
export function ClearRepair({
  held,
  scope,
}: {
  held: ReadonlySignal<HeldRepairView | null>;
  /** The session and car the page shows: what the clear names (the caller may be in more than one live race). */
  scope: ReadonlySignal<LiveScope | null>;
}) {
  const user = useCurrentUser();
  const state = useRepairClear();
  const asking = useSignal(false);
  const view = held.value;
  const target = scope.value;
  if (!user.value || !view || !target || target.carIdx === null) return null;
  const { sessionKey, carIdx } = target;

  const clear = async () => {
    await state.clear({ sessionKey, carIdx });
    asking.value = false;
  };

  return (
    <span class="ml-2 inline-flex flex-wrap items-center gap-2">
      {asking.value ? (
        <span role="group" aria-label="Clear the held repair time">
          Clear about {formatRepair(view.leftS + view.optLeftS)} of repairs?{' '}
          <button type="button" class={KEY} disabled={state.clearing.value} onClick={clear}>
            Clear
          </button>{' '}
          <button
            type="button"
            class={KEY}
            disabled={state.clearing.value}
            onClick={() => {
              asking.value = false;
            }}
          >
            Cancel
          </button>
        </span>
      ) : (
        <button
          type="button"
          class={KEY}
          onClick={() => {
            asking.value = true;
          }}
        >
          Clear
        </button>
      )}
      {state.error.value && (
        <span role="alert" class="text-warning-500">
          {state.error.value}
        </span>
      )}
    </span>
  );
}
