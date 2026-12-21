import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { AccountStatus } from '../generated/AccountStatus.js';

const MUTED = { color: 'var(--color-text-muted)', fontSize: '0.85rem' };
const CHECK_EVERY_MS = 5000;

type ConnStatus = 'checking' | 'connected' | 'disconnected';

const CONN_COLOR: Record<ConnStatus, string> = {
  connected: 'var(--color-brand-500)',
  disconnected: 'var(--color-danger-500)',
  checking: 'var(--color-text-muted)',
};

const CONN_LABEL: Record<ConnStatus, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  checking: 'Checking…',
};

/** Returns a user-facing validation message, or null when the address is usable (empty is allowed). */
export function validateServerUrl(url: string): string | null {
  const value = url.trim();
  if (!value) return null;
  if (!/^https?:\/\/[^/?#]+\/?$/.test(value))
    return 'Server URL must be an address like https://iengineer.example';
  return null;
}

interface AccountSectionProps {
  /** The address in the form, edited with the rest of the Connection tab and saved by its Save. */
  serverUrl: string;
  /** The address saved last; sign-in uses this one. */
  savedServerUrl: string;
  onServerUrlChange: (value: string) => void;
}

/**
 * Desktop sign-in (Docs/Specs/iracing-account-link.md §6): the server's address, and signing in to it so this client
 * belongs to you. Once signed in, joining an iRacing session links your iRacing account. Signing in is also how the
 * app gets its Redis connection (Docs/Specs/client-redis-credentials.md §2), so the Telemetry line lives here.
 */
export function AccountSection({
  serverUrl,
  savedServerUrl,
  onServerUrlChange,
}: AccountSectionProps) {
  const [status, setStatus] = useState<AccountStatus | null>(null);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let unmounted = false;
    invoke<AccountStatus>('account_status')
      .then((s) => !unmounted && setStatus(s))
      .catch(console.error);
    listen<AccountStatus>('account://changed', (e) => setStatus(e.payload)).then((fn) => {
      if (unmounted) fn();
      else unlisten = fn;
    });
    return () => {
      unmounted = true;
      unlisten?.();
    };
  }, []);

  const unsaved = serverUrl.trim() !== savedServerUrl;
  const urlError = validateServerUrl(serverUrl);
  const run = (command: string) => () => void invoke(command).catch(console.error);

  return (
    <>
      <h2>Account</h2>
      <p style={MUTED}>
        Sign in to your iEngineer server so this PC belongs to you. Then join an iRacing session to
        link your iRacing account.
      </p>
      {urlError && (
        <p role="alert" style={{ color: 'var(--color-danger-500)', fontSize: '0.85rem' }}>
          {urlError}
        </p>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <label htmlFor="server-url" style={{ width: '9rem' }}>
          Server URL
        </label>
        <input
          id="server-url"
          type="text"
          placeholder="https://iengineer.example"
          style={{ flex: 1 }}
          value={serverUrl}
          onInput={(e) => onServerUrlChange((e.target as HTMLInputElement).value)}
        />
      </div>
      <div
        data-testid="account-status"
        style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
      >
        {unsaved ? (
          <span style={MUTED}>Save the server URL to sign in.</span>
        ) : (
          status && <StatusLine status={status} run={run} />
        )}
      </div>
      <div
        data-testid="telemetry-status"
        style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}
      >
        <span style={{ width: '9rem' }}>Telemetry</span>
        <TelemetryLine status={status} />
      </div>
    </>
  );
}

/** Where telemetry goes: the connection the server issued at sign-in, checked every few seconds. */
function TelemetryLine({ status }: { status: AccountStatus | null }) {
  const target = status?.state === 'signedIn' ? status.redisTarget : null;
  const [conn, setConn] = useState<ConnStatus>('checking');

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setConn('checking');
    const check = () =>
      invoke<boolean>('check_redis')
        .then((ok) => !cancelled && setConn(ok ? 'connected' : 'disconnected'))
        .catch(() => !cancelled && setConn('disconnected'));
    check();
    const id = setInterval(check, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [target]);

  if (status?.state === 'versionMismatch')
    return (
      <span style={MUTED}>Not sending: the app and the server are on different versions.</span>
    );
  if (status?.state !== 'signedIn') return <span style={MUTED}>Sign in to publish telemetry.</span>;
  if (!target) return <span style={MUTED}>The server has no Redis address for clients.</span>;
  return (
    <>
      <span
        class={`conn-status ${conn}`}
        style={{ color: CONN_COLOR[conn], fontWeight: 600, whiteSpace: 'nowrap' }}
      >
        ● {CONN_LABEL[conn]}
      </span>
      <span style={MUTED}>{target}</span>
    </>
  );
}

function StatusLine({
  status,
  run,
}: {
  status: AccountStatus;
  run: (command: string) => () => void;
}) {
  switch (status.state) {
    case 'noServer':
      return (
        <span style={MUTED}>Enter your iEngineer server's address and save it to sign in.</span>
      );
    case 'signedOut':
      return (
        <>
          <span>Not signed in</span>
          <button onClick={run('account_sign_in')}>Sign in</button>
          {status.message && (
            <span role="alert" style={{ color: 'var(--color-danger-500)', fontSize: '0.85rem' }}>
              {status.message}
            </span>
          )}
        </>
      );
    case 'signingIn':
      return (
        <>
          <span>Waiting for the browser…</span>
          <button onClick={run('account_cancel_sign_in')}>Cancel</button>
        </>
      );
    case 'signedIn':
      return (
        <>
          <span style={{ color: 'var(--color-brand-500)' }}>Signed in as {status.displayName}</span>
          <button onClick={run('account_sign_out')}>Sign out</button>
          <span style={MUTED}>Join an iRacing session to link your iRacing account.</span>
        </>
      );
    case 'unreachable':
      return (
        <>
          <span style={{ color: 'var(--color-danger-500)' }}>
            Can't reach the server: {status.message}
          </span>
          <button onClick={run('account_retry')}>Retry</button>
        </>
      );
    case 'unsupported':
      return <span style={MUTED}>This server doesn't support desktop sign-in.</span>;
    case 'versionMismatch':
      return (
        <>
          <span style={{ color: 'var(--color-danger-500)' }}>
            Version mismatch: this app is {status.clientVersion}, the server is{' '}
            {status.serverVersion}.
          </span>
          <button onClick={run('account_retry')}>Check again</button>
        </>
      );
  }
}
