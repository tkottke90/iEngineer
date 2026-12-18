import { isStreamUrl } from '@iracing-engineer/types';
import { batch, useSignal } from '@preact/signals';
import type { ThemeInput } from '@tkottke90/theme-hexagon-tactical';
import { useRef } from 'preact/hooks';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { readCameraPrefs, writeCameraPref } from '@/components/camera/camera.utils';
import { attempt } from '@/models/overlay-list.model';
import type { User } from '@/models/user.model';
import { accountActions, useCurrentUser } from '@/services/user.service';
import { withoutPath } from './general-page';
import { PreferencesLayout, PreferencesPanel } from './preferences-layout';

/** `/preferences/streaming` (Docs/Specs/preferences.md §2): the streaming features on or off, and the stream URL. */
export function StreamingPage() {
  const user = useCurrentUser().value;
  return (
    <PreferencesLayout page="streaming">
      {user ? (
        <>
          <PreferencesPanel title="Streaming features">
            <StreamingSwitch user={user} />
          </PreferencesPanel>
          <PreferencesPanel title="Stream URL">
            <StreamUrlForm user={user} />
          </PreferencesPanel>
        </>
      ) : (
        <p class="text-sm text-text-muted">Loading…</p>
      )}
    </PreferencesLayout>
  );
}

function StreamingSwitch({ user }: { user: User }) {
  const input = useRef<ThemeInput>(null);
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  return (
    <div class="flex flex-col gap-2">
      <label class="flex items-center gap-2 text-sm">
        <theme-input
          ref={input}
          type="checkbox"
          aria-label="Streaming features"
          checked={user.preferences.streaming.enabled}
          disabled={busy.value}
          onChange={async (e) => {
            const on = e.currentTarget.checked;
            batch(() => {
              busy.value = true;
              error.value = null;
            });
            const outcome = await attempt(
              () => accountActions.setPreferences({ streaming: { enabled: on } }),
              'account',
            );
            batch(() => {
              busy.value = false;
              if (!outcome.ok) error.value = outcome.message;
            });
            // The element changed itself when clicked; the prop did not, so Preact would leave it showing the failed state.
            if (!outcome.ok && input.current) input.current.checked = !on;
          }}
        />
        Streaming features
      </label>
      <p class="m-0 text-xs text-text-muted">
        Off hides Stream Control from the menus and the camera drawer in Race Control. Overlay URLs
        in OBS keep working.
      </p>
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
    </div>
  );
}

function StreamUrlForm({ user }: { user: User }) {
  const accountUrl = user.preferences.streaming.url;
  const draft = useSignal(accountUrl ?? '');
  const own = useSignal(readCameraPrefs().streamUrl);
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);

  const save = async (url: string | null) => {
    if (url !== null && !isStreamUrl(url)) {
      error.value = 'Enter an http or https URL';
      return;
    }
    batch(() => {
      busy.value = true;
      error.value = null;
    });
    const outcome = await attempt(
      () => accountActions.setPreferences({ streaming: { url } }),
      'account',
    );
    batch(() => {
      busy.value = false;
      if (outcome.ok) draft.value = outcome.value.preferences.streaming.url ?? '';
      else error.value = withoutPath(outcome.message);
    });
  };

  const trimmed = draft.value.trim();
  return (
    <form
      aria-label="Stream URL"
      class="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save(trimmed);
      }}
    >
      <span class="flex gap-2">
        <input
          class={INPUT}
          type="url"
          name="stream-url"
          aria-label="Stream URL"
          placeholder="https://…"
          value={draft.value}
          onInput={(e) => (draft.value = e.currentTarget.value)}
        />
        <button
          type="submit"
          class={KEY}
          disabled={busy.value || !trimmed || trimmed === accountUrl}
        >
          Save
        </button>
        {accountUrl && (
          <button type="button" class={KEY} disabled={busy.value} onClick={() => void save(null)}>
            Clear
          </button>
        )}
      </span>
      <p class="m-0 text-xs text-text-muted">
        Played in the camera drawer and on the Stream Control overview, in every browser you sign in
        to.
      </p>
      {own.value && (
        <p class="m-0 text-xs text-text-muted">
          This browser uses its own: <code class="break-all">{own.value}</code>{' '}
          <button
            type="button"
            class="text-text-muted underline hover:text-text"
            onClick={() => {
              writeCameraPref('streamUrl', null);
              own.value = null;
            }}
          >
            Use the account's
          </button>
        </p>
      )}
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
    </form>
  );
}
