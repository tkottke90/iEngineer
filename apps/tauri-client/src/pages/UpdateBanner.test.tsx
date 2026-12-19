import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { UpdateBanner } from './UpdateBanner.js';

// No Vitest globals in this project: testing-library's auto-cleanup does not register.
beforeEach(cleanup);

const tauri = vi.hoisted(() => ({
  status: { state: 'idle' } as unknown,
  emit: null as ((payload: unknown) => void) | null,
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
    tauri.emit = (payload) => cb({ payload });
    return Promise.resolve(() => {});
  }),
}));

const available = {
  state: 'available',
  version: '1.5.0',
  notes: 'Faster laps',
  serverVersion: '1.4.2',
  majorDiffersFromServer: false,
};

describe('UpdateBanner', () => {
  it('says nothing when there is no update', async () => {
    tauri.status = { state: 'upToDate' };
    const view = render(<UpdateBanner />);
    await act(async () => {});
    expect(view.container.textContent).toBe('');
  });

  it('offers the update with its notes and installs only on the button press', async () => {
    tauri.invoked = [];
    tauri.status = available;
    const view = render(<UpdateBanner />);
    await act(async () => {});
    expect(view.getByTestId('update-available').textContent).toContain(
      'Version 1.5.0 is available',
    );
    expect(view.getByTestId('update-available').textContent).toContain('Faster laps');
    expect(tauri.invoked).not.toContain('update_install');
    fireEvent.click(view.getByText('Install and restart'));
    expect(tauri.invoked).toContain('update_install');
  });

  it('warns when the update is on another major than the server', async () => {
    tauri.status = { ...available, version: '2.0.0', majorDiffersFromServer: true };
    const view = render(<UpdateBanner />);
    await act(async () => {});
    expect(view.getByTestId('update-major-warning').textContent).toContain('different');
  });

  it('follows the download and a failure as events arrive', async () => {
    tauri.status = available;
    const view = render(<UpdateBanner />);
    await act(async () => {});
    await act(async () => tauri.emit?.({ state: 'downloading', version: '1.5.0', percent: 40 }));
    expect(view.getByTestId('update-progress').textContent).toContain('40%');
    await act(async () => tauri.emit?.({ state: 'failed', message: 'signature mismatch' }));
    expect(view.getByTestId('update-failed').textContent).toContain('signature mismatch');
  });
});
