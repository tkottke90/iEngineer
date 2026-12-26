import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import type { AppConfig } from '../generated/AppConfig.js';
import { ObsSection } from './ObsSection.js';

beforeEach(cleanup);

const tauri = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  config: {} as Record<string, unknown>,
  refuse: null as string | null,
  invoke: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => {
    tauri.invoke(cmd, args);
    if (cmd === 'obs_status') return Promise.resolve(tauri.status);
    if (cmd === 'get_config') return Promise.resolve(tauri.config);
    return tauri.refuse ? Promise.reject(tauri.refuse) : Promise.resolve(null);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

const CONFIG = { obs_enabled: false, obs_url: 'ws://127.0.0.1:4455' } as AppConfig;

function mount(status: Record<string, unknown> = {}) {
  tauri.config = CONFIG as unknown as Record<string, unknown>;
  tauri.status = { status: 'disabled', hasPassword: false, serverOutdated: false, ...status };
  tauri.refuse = null;
  tauri.invoke.mockClear();
  return render(<ObsSection config={CONFIG} />);
}

const called = (command: string) =>
  tauri.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);

describe('ObsSection', () => {
  it('turns OBS control on only when the user presses the switch', async () => {
    const view = mount();
    expect(called('set_obs_enabled')).toEqual([]);
    fireEvent.click(view.getByRole('switch'));
    await waitFor(() => expect(called('set_obs_enabled')).toEqual([{ enabled: true }]));
  });

  it('saves the address, and the password only when one was typed', async () => {
    const view = mount({ hasPassword: true });
    fireEvent.click(view.getByText('Save OBS settings'));
    await waitFor(() => expect(called('set_obs_url')).toHaveLength(1));
    expect(called('set_obs_password')).toEqual([]);

    const password = view.getByLabelText('Password') as HTMLInputElement;
    fireEvent.input(password, { target: { value: 'hunter2' } });
    fireEvent.click(view.getByText('Save OBS settings'));
    await waitFor(() => expect(called('set_obs_password')).toEqual([{ password: 'hunter2' }]));
    await waitFor(() => expect(password.value).toBe(''));
  });

  it('says why it is not connected', async () => {
    const view = mount({ status: 'auth_failed' });
    await waitFor(() =>
      expect(view.getByTestId('obs-status').textContent).toContain('refused the password'),
    );
  });

  it('says when the server is too old', async () => {
    const view = mount({ status: 'connected', serverOutdated: true });
    await waitFor(() =>
      expect(view.getByTestId('obs-status').textContent).toContain('server needs an update'),
    );
  });

  it('shows the reason a change was refused', async () => {
    const view = mount();
    tauri.refuse = 'Sign in first';
    fireEvent.click(view.getByRole('switch'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Sign in first'));
  });
});
