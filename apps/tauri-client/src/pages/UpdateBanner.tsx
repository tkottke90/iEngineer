import { useEffect, useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { UpdateStatus } from '../generated/UpdateStatus.js';

const bar = {
  background: '#1e3a5f',
  color: '#dbeafe',
  padding: '0.6rem 0.9rem',
  fontSize: '0.9rem',
} as const;

/**
 * Tells the user a newer release exists and installs it only when they press the button
 * (Docs/Specs/release-deployment.md §4). Nothing here installs on its own.
 */
export function UpdateBanner() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let unmounted = false;
    invoke<UpdateStatus>('update_status')
      .then((s) => !unmounted && setStatus(s))
      .catch(console.error);
    listen<UpdateStatus>('update://changed', (e) => setStatus(e.payload)).then((fn) => {
      if (unmounted) fn();
      else unlisten = fn;
    });
    return () => {
      unmounted = true;
      unlisten?.();
    };
  }, []);

  if (!status) return null;

  if (status.state === 'available') {
    return (
      <div role="status" data-testid="update-available" style={bar}>
        <strong>Version {status.version} is available.</strong>{' '}
        <button type="button" onClick={() => invoke('update_install').catch(console.error)}>
          Install and restart
        </button>
        {status.majorDiffersFromServer && (
          <div data-testid="update-major-warning">
            The server is on {status.serverVersion}. After this update the app and the server will
            be on different major versions, and no telemetry will be sent until the server is
            updated too.
          </div>
        )}
        {status.notes && (
          <pre style={{ whiteSpace: 'pre-wrap', margin: '0.4rem 0 0' }}>{status.notes}</pre>
        )}
      </div>
    );
  }
  if (status.state === 'downloading') {
    return (
      <div role="status" data-testid="update-progress" style={bar}>
        Downloading {status.version}
        {status.percent !== null ? `… ${status.percent}%` : '…'}
      </div>
    );
  }
  if (status.state === 'installing') {
    return (
      <div role="status" data-testid="update-progress" style={bar}>
        Installing {status.version}; the app restarts when it is done.
      </div>
    );
  }
  if (status.state === 'failed') {
    return (
      <div
        role="alert"
        data-testid="update-failed"
        style={{ ...bar, background: '#7f1d1d', color: '#fee2e2' }}
      >
        Update failed: {status.message}
      </div>
    );
  }
  return null;
}
