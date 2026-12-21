import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { UpdateControl, UpdateFailedAlert } from './UpdateControl.js';

// No Vitest globals in this project: testing-library's auto-cleanup does not register.
beforeEach(() => {
  cleanup();
  tauri.listeners = [];
});

const tauri = vi.hoisted(() => ({
  status: { state: 'idle' } as unknown,
  listeners: [] as ((payload: unknown) => void)[],
  invoked: [] as string[],
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string) => {
    tauri.invoked.push(cmd);
    return Promise.resolve(cmd === 'update_status' ? tauri.status : null);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((_name: string, cb: (e: { payload: unknown }) => void) => {
    tauri.listeners.push((payload) => cb({ payload }));
    return Promise.resolve(() => {});
  }),
}));

const emit = (payload: unknown) => tauri.listeners.forEach((l) => l(payload));

const available = {
  state: 'available',
  version: '1.5.0',
  notes: 'Faster laps',
  serverVersion: '1.4.2',
  majorDiffersFromServer: false,
};

describe('UpdateControl', () => {
  it('shows nothing when there is no update', async () => {
    tauri.status = { state: 'upToDate' };
    const view = render(<UpdateControl />);
    await act(async () => {});
    expect(view.container.textContent).toBe('');
  });

  it('offers an Upgrade key and installs only on the press', async () => {
    tauri.invoked = [];
    tauri.status = available;
    const view = render(<UpdateControl />);
    await act(async () => {});
    expect(tauri.invoked).not.toContain('update_install');
    fireEvent.click(view.getByText(/Upgrade to 1\.5\.0/));
    expect(tauri.invoked).toContain('update_install');
  });

  it('keeps the release notes one press away', async () => {
    tauri.status = available;
    const view = render(<UpdateControl />);
    await act(async () => {});
    fireEvent.click(view.getByText('Notes'));
    expect(view.container.textContent).toContain('Faster laps');
  });

  it('asks first when the update is on another major than the server', async () => {
    tauri.invoked = [];
    tauri.status = { ...available, version: '2.0.0', majorDiffersFromServer: true };
    const view = render(<UpdateControl />);
    await act(async () => {});
    fireEvent.click(view.getByText(/Upgrade to 2\.0\.0/));
    expect(tauri.invoked).not.toContain('update_install');
    expect(view.getByTestId('update-major-warning').textContent).toContain(
      'different major versions',
    );
    fireEvent.click(view.getByText('Install and restart'));
    expect(tauri.invoked).toContain('update_install');
  });

  it('follows the download as events arrive, and offers another try after a failure', async () => {
    tauri.status = available;
    const view = render(
      <>
        <UpdateControl />
        <UpdateFailedAlert />
      </>,
    );
    await act(async () => {});
    await act(async () => emit({ state: 'downloading', version: '1.5.0', percent: 40 }));
    expect(view.getByTestId('update-progress').textContent).toContain('40%');
    await act(async () => emit({ state: 'failed', message: 'signature mismatch' }));
    expect(view.getByTestId('update-failed').textContent).toContain('signature mismatch');
    tauri.invoked = [];
    fireEvent.click(view.getByText('Check again'));
    expect(tauri.invoked).toContain('update_check');
  });
});
