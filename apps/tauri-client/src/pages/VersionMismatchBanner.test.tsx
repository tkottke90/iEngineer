import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { VersionMismatchBanner, mismatchAdvice } from './VersionMismatchBanner.js';

// No Vitest globals in this project: testing-library's auto-cleanup does not register.
beforeEach(cleanup);

const tauri = vi.hoisted(() => ({
  status: { state: 'signedOut', message: null } as unknown,
  emit: null as ((payload: unknown) => void) | null,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string) =>
    cmd === 'account_status' ? Promise.resolve(tauri.status) : Promise.resolve(null),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((_name: string, cb: (e: { payload: unknown }) => void) => {
    tauri.emit = (payload) => cb({ payload });
    return Promise.resolve(() => {});
  }),
}));

const mismatch = { state: 'versionMismatch', serverVersion: '2.1.0', clientVersion: '1.4.2' };

describe('mismatchAdvice', () => {
  it('tells the user to update the app when it is on the older major', () => {
    expect(mismatchAdvice('2.1.0', '1.4.2')).toMatch(/Update this app/);
  });

  it('tells the user to update the server when the app is newer', () => {
    expect(mismatchAdvice('1.9.0', '2.0.0')).toMatch(/update the server/);
  });
});

describe('VersionMismatchBanner', () => {
  it('says nothing while the versions agree', async () => {
    tauri.status = { state: 'signedIn', displayName: 'Jane', redisTarget: null };
    const view = render(<VersionMismatchBanner />);
    await act(async () => {});
    expect(view.queryByTestId('version-mismatch')).toBeNull();
  });

  it('names both versions and says nothing is sent', async () => {
    tauri.status = mismatch;
    const view = render(<VersionMismatchBanner />);
    const banner = await view.findByTestId('version-mismatch');
    expect(banner.textContent).toContain('1.4.2');
    expect(banner.textContent).toContain('2.1.0');
    expect(banner.textContent).toContain('Telemetry is not being sent');
  });

  it('appears when the account changes to a mismatch and goes when it clears', async () => {
    tauri.status = { state: 'signedOut', message: null };
    const view = render(<VersionMismatchBanner />);
    await act(async () => {});
    expect(view.queryByTestId('version-mismatch')).toBeNull();

    act(() => tauri.emit?.(mismatch));
    await waitFor(() => expect(view.getByTestId('version-mismatch')).toBeTruthy());

    act(() => tauri.emit?.({ state: 'signedIn', displayName: 'Jane', redisTarget: null }));
    await waitFor(() => expect(view.queryByTestId('version-mismatch')).toBeNull());
  });
});
