import { useState } from 'preact/hooks';
import { invoke } from '@tauri-apps/api/core';
import type { UpdateStatus } from '../generated/UpdateStatus.js';
import { useTauriValue } from '../useTauri.js';
import { Plate } from './Plate.js';
import { StatusTag } from './StatusTag.js';

const AMBER =
  '[--face-hi:var(--color-warning-500)] [--face:var(--color-warning-500)] [--face-lo:#a86a05] [--ink:var(--color-void)]';

export const useUpdateStatus = () =>
  useTauriValue<UpdateStatus>('update_status', 'update://changed');

const install = () => invoke('update_install').catch(console.error);

/**
 * The title bar's update control (Docs/Specs/release-deployment.md §4). Nothing installs on its own: the key installs
 * when pressed, or, when the new version is on another major than the server, first asks with the warning.
 */
export function UpdateControl() {
  const status = useUpdateStatus();
  const [open, setOpen] = useState(false);
  if (!status) return null;

  if (status.state === 'downloading') {
    return (
      <span data-testid="update-progress" role="status" class="mr-3">
        <StatusTag state="on">
          Downloading {status.version}
          {status.percent !== null ? ` · ${status.percent}%` : ''}
        </StatusTag>
      </span>
    );
  }
  if (status.state === 'installing') {
    return (
      <span data-testid="update-progress" role="status" class="mr-3">
        <StatusTag state="on">Installing {status.version}, then restarting</StatusTag>
      </span>
    );
  }
  if (status.state === 'failed') {
    return (
      <button
        type="button"
        class="ht-navkey mr-3 px-2.5! py-0.5! text-[10px]!"
        onClick={() => invoke('update_check').catch(console.error)}
      >
        Check again
      </button>
    );
  }
  if (status.state !== 'available') return null;

  const major = status.majorDiffersFromServer;
  return (
    <div class="relative mr-3 flex items-center gap-2" data-testid="update-available">
      <button
        type="button"
        class={`ht-navkey px-2.5! py-0.5! text-[10px]! ${major ? AMBER : '[--face-hi:var(--color-brand-400)] [--face:var(--color-brand-500)] [--face-lo:var(--color-brand-600)] [--ink:var(--color-brand-900)]'}`}
        aria-expanded={open}
        onClick={() => (major ? setOpen(!open) : install())}
      >
        {major ? '⚠ ' : '⇧ '}Upgrade to {status.version}
      </button>
      {status.notes && !major && (
        <button
          type="button"
          class="ht-bare text-xs text-text-muted underline"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          Notes
        </button>
      )}
      {open && (
        <div class="absolute top-full right-0 z-10 mt-3 w-96">
          <Plate title={`Upgrade to ${status.version}`} tone={major ? 'warn' : 'default'}>
            {major && (
              <p data-testid="update-major-warning" class="mb-2">
                The server is on {status.serverVersion}. After this update the app and the server
                will be on different major versions, and no telemetry will be sent until the server
                is updated too.
              </p>
            )}
            {status.notes && (
              <pre class="mb-3 max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-text-muted">
                {status.notes}
              </pre>
            )}
            <div class="flex justify-end gap-2">
              <button
                type="button"
                class="ht-navkey px-2.5! py-0.5! text-[10px]!"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                class="ht-navkey px-2.5! py-0.5! text-[10px]!"
                onClick={install}
              >
                Install and restart
              </button>
            </div>
          </Plate>
        </div>
      )}
    </div>
  );
}

/** Under the header: the failure, in words, while the key offers another try. */
export function UpdateFailedAlert() {
  const status = useUpdateStatus();
  if (status?.state !== 'failed') return null;
  return (
    <Plate tone="bad" role="alert" data-testid="update-failed">
      <strong>Update failed.</strong> {status.message}
    </Plate>
  );
}
