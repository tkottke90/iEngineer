import { batch, useSignal } from '@preact/signals';
import { KEY } from '@/components/camera/camera-controls';
import { attempt } from '@/models/overlay-list.model';
import type { User } from '@/models/user.model';

export interface IracingAccountActions {
  accept(): Promise<unknown>;
  dismiss(): Promise<unknown>;
}

const LABEL = 'text-[0.6875rem] font-semibold tracking-widest text-text-muted uppercase';

/** "Jane Doe · 123456", or the bare id when no name was seen. */
export function accountLabel(id: string, name: string | null): string {
  return name ? `${name} · ${id}` : id;
}

/**
 * The iRacing account (Docs/Specs/iracing-account-link.md §5): the linked account, the hint for linking one, and a
 * pending sighting to link or dismiss. With `onUnlink` (the Preferences page) the linked account has a button that
 * asks to clear it, and the page renders the confirmation; without it (the user menu) it links to Preferences.
 */
export function IracingAccount({
  user,
  actions,
  onUnlink,
  unlinkLabel = 'Unlink',
  titled = true,
}: {
  user: User;
  actions: IracingAccountActions;
  onUnlink?: () => void;
  unlinkLabel?: string;
  /** Its own "iRacing account" label; off where a panel already names it. */
  titled?: boolean;
}) {
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const pending = user.iracingPending;

  const run = async (action: () => Promise<unknown>) => {
    batch(() => {
      busy.value = true;
      error.value = null;
    });
    const outcome = await attempt(action, 'account');
    batch(() => {
      busy.value = false;
      if (!outcome.ok) error.value = outcome.message;
    });
  };

  return (
    <div class="mt-2 flex flex-col gap-2 text-sm">
      {titled && <span class={LABEL}>iRacing account</span>}
      {user.iracingId ? (
        <span class="flex items-center justify-between gap-3">
          <span class="truncate">{accountLabel(user.iracingId, user.iracingName)}</span>
          {onUnlink ? (
            <button type="button" class={KEY} onClick={onUnlink}>
              {unlinkLabel}
            </button>
          ) : (
            <a
              href="/preferences/general"
              class="shrink-0 text-xs text-text-muted underline hover:text-text"
            >
              Manage in Preferences
            </a>
          )}
        </span>
      ) : (
        !pending && (
          <span class="max-w-64 text-text-muted">
            Sign in to the iEngineer desktop app and join an iRacing session to link your account.
          </span>
        )
      )}
      {pending && (
        <div class="flex max-w-64 flex-col gap-2 border-l-2 border-warning-500 pl-2">
          <span>
            {pending.reason === 'taken'
              ? `iRacing account ${pending.id}${pending.name ? ` (${pending.name})` : ''} is linked to another user. Running it in a session proves it's yours.`
              : `Seen in iRacing as ${accountLabel(pending.id, pending.name)}.${
                  user.iracingId ? ` Use this account instead of ${user.iracingId}?` : ''
                }`}
          </span>
          <span class="flex gap-2">
            <button
              type="button"
              class={KEY}
              disabled={busy.value}
              onClick={() => void run(actions.accept)}
            >
              Use this account
            </button>
            <button
              type="button"
              class={KEY}
              disabled={busy.value}
              onClick={() => void run(actions.dismiss)}
            >
              Dismiss
            </button>
          </span>
        </div>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-danger-500">
          {error}
        </p>
      )}
    </div>
  );
}
