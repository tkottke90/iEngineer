import { batch, useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { KEY } from '@/components/camera/camera-controls';
import { ConfirmDialog } from '@/components/dialog';
import { attempt } from '@/models/overlay-list.model';
import { userClientsApi, type UserClient } from '@/services/user-clients.service';

const CELL = 'border-b border-border px-3 py-2 align-top';
const RELOAD_MS = 10_000;

/** The first 8 characters: enough to tell a user's few clients apart. */
export const shortId = (clientId: string) => clientId.slice(0, 8);

/** "12 Dec 2026". */
export function registeredText(at: Date, timeZone?: string): string {
  return at.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

/** "v1.3.0", or "—" while the app has not registered since the server began recording it. */
export const versionText = (clientVersion: string | null) =>
  clientVersion ? `v${clientVersion}` : '—';

/** "● Connected", "Last seen 9 Dec, 21:40" or "Never seen". */
export function statusText(
  client: Pick<UserClient, 'connected' | 'lastSeenAt'>,
  timeZone?: string,
): string {
  if (client.connected) return '● Connected';
  if (!client.lastSeenAt) return 'Never seen';
  const when = client.lastSeenAt.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
  return `Last seen ${when}`;
}

/**
 * The caller's desktop clients (Docs/Specs/preferences.md §2): connected now or when last seen, reloaded every 10 s
 * while the tab is visible, each removable. `doc` and `timeZone` are for tests.
 */
export function ClientsList({
  api = userClientsApi,
  doc = document,
  timeZone,
}: {
  api?: typeof userClientsApi;
  doc?: Document;
  timeZone?: string;
}) {
  const clients = useSignal<UserClient[] | null>(null);
  const error = useSignal<string | null>(null);
  const removing = useSignal<UserClient | null>(null);

  const load = async () => {
    const outcome = await attempt(api.list, 'client');
    batch(() => {
      if (outcome.ok) {
        clients.value = outcome.value;
        error.value = null;
      } else error.value = outcome.message;
    });
  };

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const hidden = () => doc.visibilityState === 'hidden';
    const sync = () => {
      if (timer) clearInterval(timer);
      timer = null;
      if (hidden()) return;
      void load();
      timer = setInterval(() => void load(), RELOAD_MS);
    };
    sync();
    doc.addEventListener('visibilitychange', sync);
    return () => {
      if (timer) clearInterval(timer);
      doc.removeEventListener('visibilitychange', sync);
    };
  }, [api, doc]); // eslint-disable-line react-hooks/exhaustive-deps -- load reads the signals, not stale props

  const list = clients.value;
  return (
    <div class="flex flex-col gap-2">
      {error.value && (
        <p role="alert" class="m-0 text-sm text-danger-500">
          {error.value}
        </p>
      )}
      {list === null && !error.value && <p class="m-0 text-sm text-text-muted">Loading…</p>}
      {list?.length === 0 && (
        <p class="m-0 text-sm text-text-muted">
          Sign in from the iEngineer desktop app to add one.
        </p>
      )}
      {list && list.length > 0 && (
        <>
          <ul aria-label="Desktop clients" class="m-0 flex list-none flex-col gap-2 p-0 md:hidden">
            {list.map((c) => (
              <li
                key={c.clientId}
                class="flex items-start justify-between gap-3 border-b border-border pb-2 text-sm"
              >
                <span class="flex flex-col">
                  <code title={c.clientId}>{shortId(c.clientId)}</code>
                  <span class="text-xs text-text-muted">
                    Registered {registeredText(c.registeredAt, timeZone)} ·{' '}
                    {versionText(c.clientVersion)}
                  </span>
                  <span class={c.connected ? 'text-success-500' : 'text-text-muted'}>
                    {statusText(c, timeZone)}
                  </span>
                </span>
                <button type="button" class={KEY} onClick={() => (removing.value = c)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <table aria-label="Desktop clients" class="hidden w-full text-sm md:table">
            <thead class="text-left text-xs tracking-widest text-text-muted uppercase">
              <tr>
                <th class={CELL} scope="col">
                  Client
                </th>
                <th class={CELL} scope="col">
                  Registered
                </th>
                <th class={CELL} scope="col">
                  Version
                </th>
                <th class={CELL} scope="col">
                  Status
                </th>
                <th class={CELL} scope="col">
                  <span class="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.clientId}>
                  <td class={CELL}>
                    <code title={c.clientId}>{shortId(c.clientId)}</code>
                  </td>
                  <td class={CELL}>{registeredText(c.registeredAt, timeZone)}</td>
                  <td
                    class={CELL}
                    title={c.clientVersion ? undefined : 'Not known until the app next signs in'}
                  >
                    {versionText(c.clientVersion)}
                  </td>
                  <td class={`${CELL} ${c.connected ? 'text-success-500' : 'text-text-muted'}`}>
                    {statusText(c, timeZone)}
                  </td>
                  <td class={`${CELL} text-right`}>
                    <button type="button" class={KEY} onClick={() => (removing.value = c)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {removing.value && (
        <ConfirmDialog
          title={`Remove client ${shortId(removing.value.clientId)}?`}
          confirmLabel="Remove"
          pendingLabel="Removing…"
          onClose={() => (removing.value = null)}
          onConfirm={async () => {
            const id = removing.value!.clientId;
            const outcome = await attempt(() => api.remove(id), 'client');
            if (outcome.ok) {
              batch(() => {
                removing.value = null;
                clients.value = (clients.value ?? []).filter((c) => c.clientId !== id);
              });
            }
            return outcome;
          }}
        >
          The app on that PC loses its connection and must sign in again to reconnect.
        </ConfirmDialog>
      )}
    </div>
  );
}
