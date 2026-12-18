import { batch, useSignal } from '@preact/signals';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { IracingAccount } from '@/components/layout/iracing-account';
import { attempt } from '@/models/overlay-list.model';
import type { User } from '@/models/user.model';
import { accountActions, iracingActions, useCurrentUser } from '@/services/user.service';
import { ClientsList } from './clients-list';
import { PreferencesLayout, PreferencesPanel } from './preferences-layout';

/** The server names the field ("displayName: …"); the form already says which field it is. */
export const withoutPath = (message: string) => message.replace(/^[\w.]+: /, '');

/** `/preferences/general` (Docs/Specs/preferences.md §2): the name others see, the iRacing account, the desktop clients. */
export function GeneralPage() {
  const user = useCurrentUser().value;
  return (
    <PreferencesLayout page="general">
      {user ? (
        <>
          <PreferencesPanel title="Display name">
            <NameForm user={user} />
          </PreferencesPanel>
          <PreferencesPanel title="iRacing account">
            <IracingPanel user={user} />
          </PreferencesPanel>
          <PreferencesPanel title="Desktop clients">
            <ClientsList />
          </PreferencesPanel>
        </>
      ) : (
        <p class="text-sm text-text-muted">Loading…</p>
      )}
    </PreferencesLayout>
  );
}

function NameForm({ user }: { user: User }) {
  const draft = useSignal(user.displayName);
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const chosen = user.displayName !== user.signInName;

  const save = async (name: string | null) => {
    batch(() => {
      busy.value = true;
      error.value = null;
    });
    const outcome = await attempt(() => accountActions.rename(name), 'account');
    batch(() => {
      busy.value = false;
      if (outcome.ok) draft.value = outcome.value.displayName;
      else error.value = withoutPath(outcome.message);
    });
  };

  const trimmed = draft.value.trim();
  return (
    <form
      aria-label="Display name"
      class="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save(trimmed);
      }}
    >
      <span class="flex gap-2">
        <input
          class={INPUT}
          name="displayName"
          aria-label="Display name"
          maxLength={64}
          value={draft.value}
          onInput={(e) => (draft.value = e.currentTarget.value)}
        />
        <button
          type="submit"
          class={KEY}
          disabled={busy.value || !trimmed || trimmed === user.displayName}
        >
          Save
        </button>
      </span>
      <p class="m-0 text-xs text-text-muted">Shown to others in sharing and on overlays you own.</p>
      {chosen && (
        <button
          type="button"
          class="self-start text-xs text-text-muted underline hover:text-text"
          disabled={busy.value}
          onClick={() => void save(null)}
        >
          Use my sign-in name ({user.signInName})
        </button>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
    </form>
  );
}

function IracingPanel({ user }: { user: User }) {
  const clearing = useSignal(false);
  return (
    <>
      <IracingAccount
        user={user}
        actions={iracingActions}
        onUnlink={() => (clearing.value = true)}
        unlinkLabel="Clear"
        titled={false}
      />
      {clearing.value && user.iracingId && (
        <ConfirmDialog
          title="Clear your iRacing account?"
          confirmLabel="Clear"
          pendingLabel="Clearing…"
          onClose={() => (clearing.value = false)}
          onConfirm={async () => {
            const outcome = await attempt(iracingActions.unlink, 'account');
            if (outcome.ok) clearing.value = false;
            return outcome;
          }}
        >
          New sessions with this ID will no longer be added. Sessions already found stay yours.
        </ConfirmDialog>
      )}
    </>
  );
}
