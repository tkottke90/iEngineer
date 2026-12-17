import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import type { AccountStatus } from '../generated/AccountStatus.js';
import { AccountSection, validateServerUrl } from './AccountSection.js';

// No Vitest globals in this project: testing-library's auto-cleanup does not register.
beforeEach(cleanup);

const tauri = vi.hoisted(() => ({
  status: { state: 'signedOut', message: null } as unknown,
  emit: null as ((payload: unknown) => void) | null,
  redisOk: true,
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => {
    tauri.invoke(cmd, args);
    if (cmd === 'account_status') return Promise.resolve(tauri.status);
    if (cmd === 'check_redis') return Promise.resolve(tauri.redisOk);
    return Promise.resolve(null);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((_name: string, cb: (e: { payload: unknown }) => void) => {
    tauri.emit = (payload) => cb({ payload });
    return Promise.resolve(() => {});
  }),
}));

const SERVER = 'https://iengineer.example';

function mount(status: AccountStatus, serverUrl = SERVER, savedServerUrl = SERVER) {
  tauri.status = status;
  tauri.invoke.mockClear();
  const onServerUrlChange = vi.fn();
  const view = render(
    <AccountSection
      serverUrl={serverUrl}
      savedServerUrl={savedServerUrl}
      onServerUrlChange={onServerUrlChange}
    />,
  );
  return { ...view, onServerUrlChange };
}

const line = (view: ReturnType<typeof render>) => view.getByTestId('account-status').textContent;
const telemetry = (view: ReturnType<typeof render>) =>
  view.getByTestId('telemetry-status').textContent;
const TARGET = 'homelab:6379 as client-c1';

describe('validateServerUrl', () => {
  it('accepts an http(s) address with or without a trailing slash', () => {
    expect(validateServerUrl('https://iengineer.example/')).toBeNull();
    expect(validateServerUrl('http://192.168.1.20:3000')).toBeNull();
  });

  it('accepts an empty address', () => {
    expect(validateServerUrl('  ')).toBeNull();
  });

  it('refuses a path, another scheme or a bare host', () => {
    expect(validateServerUrl('https://iengineer.example/app')).not.toBeNull();
    expect(validateServerUrl('redis://iengineer.example')).not.toBeNull();
    expect(validateServerUrl('iengineer.example')).not.toBeNull();
  });
});

describe('AccountSection', () => {
  it('offers Sign in when signed out, and starts it', async () => {
    const view = mount({ state: 'signedOut', message: null });
    await waitFor(() => view.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(view.getByRole('button', { name: 'Sign in' }));
    expect(tauri.invoke).toHaveBeenCalledWith('account_sign_in', undefined);
  });

  it('says why the last sign-in ended', async () => {
    const view = mount({ state: 'signedOut', message: 'Sign in to the web app first' });
    await waitFor(() =>
      expect(view.getByRole('alert').textContent).toBe('Sign in to the web app first'),
    );
  });

  it('offers Cancel while waiting for the browser', async () => {
    const view = mount({ state: 'signingIn' });
    await waitFor(() => view.getByRole('button', { name: 'Cancel' }));
    expect(line(view)).toContain('Waiting for the browser…');
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(tauri.invoke).toHaveBeenCalledWith('account_cancel_sign_in', undefined);
  });

  it('shows who is signed in with Sign out and the next step', async () => {
    const view = mount({ state: 'signedIn', displayName: 'Jane Doe', redisTarget: TARGET });
    await waitFor(() => view.getByRole('button', { name: 'Sign out' }));
    expect(line(view)).toContain('Signed in as Jane Doe');
    expect(line(view)).toContain('Join an iRacing session to link your iRacing account.');
    fireEvent.click(view.getByRole('button', { name: 'Sign out' }));
    expect(tauri.invoke).toHaveBeenCalledWith('account_sign_out', undefined);
  });

  it('offers Retry when the server cannot be reached', async () => {
    const view = mount({ state: 'unreachable', message: "Can't reach iengineer.example" });
    await waitFor(() => view.getByRole('button', { name: 'Retry' }));
    expect(line(view)).toContain("Can't reach the server: Can't reach iengineer.example");
    fireEvent.click(view.getByRole('button', { name: 'Retry' }));
    expect(tauri.invoke).toHaveBeenCalledWith('account_retry', undefined);
  });

  it('says when the server has no desktop sign-in', async () => {
    const view = mount({ state: 'unsupported' });
    await waitFor(() => expect(line(view)).toBe("This server doesn't support desktop sign-in."));
  });

  it('asks for the server address when none is saved', async () => {
    const view = mount({ state: 'noServer' }, '', '');
    await waitFor(() =>
      expect(line(view)).toBe("Enter your iEngineer server's address and save it to sign in."),
    );
  });

  it('asks to save an edited address before signing in', async () => {
    const view = mount({ state: 'signedOut', message: null }, 'https://other.example', SERVER);
    await waitFor(() => expect(line(view)).toBe('Save the server URL to sign in.'));
    expect(view.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('follows the status the app reports', async () => {
    const view = mount({ state: 'signedOut', message: null });
    await waitFor(() => view.getByRole('button', { name: 'Sign in' }));
    act(() => tauri.emit!({ state: 'signedIn', displayName: 'Jane Doe', redisTarget: TARGET }));
    expect(line(view)).toContain('Signed in as Jane Doe');
  });

  it('reports each edit of the address', () => {
    const view = mount({ state: 'signedOut', message: null });
    fireEvent.input(view.getByLabelText('Server URL'), { target: { value: 'https://x.example' } });
    expect(view.onServerUrlChange).toHaveBeenCalledWith('https://x.example');
  });

  it('shows why an address is refused', () => {
    const view = mount(
      { state: 'signedOut', message: null },
      'https://iengineer.example/app',
      SERVER,
    );
    expect(view.getByRole('alert').textContent).toBe(
      'Server URL must be an address like https://iengineer.example',
    );
  });

  describe('Telemetry line', () => {
    it('shows the connection the server issued and whether it answers', async () => {
      tauri.redisOk = true;
      const view = mount({ state: 'signedIn', displayName: 'Jane Doe', redisTarget: TARGET });
      await waitFor(() => expect(telemetry(view)).toContain('Connected'));
      expect(telemetry(view)).toContain(TARGET);
      expect(tauri.invoke).toHaveBeenCalledWith('check_redis', undefined);
    });

    it('shows an issued connection that does not answer as disconnected', async () => {
      tauri.redisOk = false;
      const view = mount({ state: 'signedIn', displayName: 'Jane Doe', redisTarget: TARGET });
      await waitFor(() => expect(telemetry(view)).toContain('Disconnected'));
      tauri.redisOk = true;
    });

    it('says the server has no Redis address for clients', async () => {
      const view = mount({ state: 'signedIn', displayName: 'Jane Doe', redisTarget: null });
      await waitFor(() =>
        expect(telemetry(view)).toBe('TelemetryThe server has no Redis address for clients.'),
      );
      expect(tauri.invoke).not.toHaveBeenCalledWith('check_redis', undefined);
    });

    it('asks to sign in while signed out, without checking Redis', async () => {
      const view = mount({ state: 'signedOut', message: null });
      await waitFor(() => view.getByRole('button', { name: 'Sign in' }));
      expect(telemetry(view)).toBe('TelemetrySign in to publish telemetry.');
      expect(tauri.invoke).not.toHaveBeenCalledWith('check_redis', undefined);
    });
  });
});
