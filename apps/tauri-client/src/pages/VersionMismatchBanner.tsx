import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { AccountStatus } from '../generated/AccountStatus.js';

/** The major of `MAJOR.MINOR.PATCH`; NaN when it is not a version. */
function majorOf(version: string): number {
  return Number.parseInt(version.split('.')[0] ?? '', 10);
}

/**
 * Which side has to change (Docs/Specs/release-deployment.md §2): the one on the older major. When a version is
 * unreadable, say only that they differ.
 */
export function mismatchAdvice(serverVersion: string, clientVersion: string): string {
  const server = majorOf(serverVersion);
  const client = majorOf(clientVersion);
  if (client < server) return 'Update this app to the same major version as the server.';
  if (client > server) return 'The server is older than this app: update the server.';
  return 'Update whichever is older so both are on the same major version.';
}

/**
 * Shown above every page while the app and the server are on different major versions. Nothing is published then, so
 * the banner says that plainly rather than leaving a quiet, empty dashboard.
 */
export function VersionMismatchBanner() {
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

  if (status?.state !== 'versionMismatch') return null;
  return (
    <div
      role="alert"
      data-testid="version-mismatch"
      style={{
        background: '#7f1d1d',
        color: '#fee2e2',
        padding: '0.6rem 0.9rem',
        fontSize: '0.9rem',
      }}
    >
      <strong>Version mismatch.</strong> This app is {status.clientVersion}; the server is{' '}
      {status.serverVersion}. Telemetry is not being sent.{' '}
      {mismatchAdvice(status.serverVersion, status.clientVersion)}
    </div>
  );
}
