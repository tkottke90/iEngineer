import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { Setup } from './Setup.js';

// No Vitest globals in this project → testing-library's auto-cleanup does not
// register; without this, renders accumulate across tests.
beforeEach(cleanup);

const invokeMock = vi.hoisted(() =>
  vi.fn((cmd: string, _args?: unknown) => {
    switch (cmd) {
      case 'get_config':
        return Promise.resolve({
          client_id: 'c1',
          camera_control_enabled: false,
          camera_refuse_while_driving: true,
          server_url: 'https://iengineer.example',
          keep_in_tray: false,
        });
      case 'autostart_status':
        return Promise.resolve(false);
      case 'set_autostart':
        return Promise.resolve(true);
      case 'account_status':
        return Promise.resolve({ state: 'signedOut', message: null });
      case 'check_redis':
        return Promise.resolve(true);
      case 'list_telemetry_fields':
      case 'get_watchlist':
        return Promise.resolve([]);
      case 'get_iracing_status':
        return Promise.resolve('Disconnected');
      case 'get_sdk_debug':
        return Promise.resolve({});
      default:
        return Promise.resolve(null);
    }
  }),
);

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

describe('Settings', () => {
  it('shows only the Connection and Debug tabs', async () => {
    const { getAllByRole } = render(<Setup />);
    await waitFor(() => expect(getAllByRole('tab').length).toBe(2));
    expect(getAllByRole('tab').map((t) => t.textContent)).toEqual(['Connection', 'Debug']);
  });

  it('Save sends the config unchanged apart from edits (client id preserved)', async () => {
    const { getByRole } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('save_config', {
        config: {
          client_id: 'c1',
          camera_control_enabled: false,
          camera_refuse_while_driving: true,
          server_url: 'https://iengineer.example',
          keep_in_tray: false,
        },
      }),
    );
  });

  it('keeps the window shell opt-in: tray and startup are off until the user turns them on', async () => {
    invokeMock.mockClear();
    const { getByRole, getByLabelText } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    const tray = getByLabelText(
      'Keep running in the tray when I close the window',
    ) as HTMLInputElement;
    const startup = getByLabelText('Start with Windows') as HTMLInputElement;
    // The page reads the startup entry from the OS; wait for that before the user acts.
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('autostart_status'));
    expect(tray.checked).toBe(false);
    expect(startup.checked).toBe(false);
    // Nothing was written just by opening the page.
    expect(invokeMock).not.toHaveBeenCalledWith('set_autostart', expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith('set_keep_in_tray', expect.anything());

    fireEvent.click(tray);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('set_keep_in_tray', { enabled: true }),
    );
    fireEvent.click(startup);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('set_autostart', { enabled: true }),
    );
    await waitFor(() => expect(startup.checked).toBe(true));
  });

  it('the camera switches live on the Status page, not in Settings', async () => {
    const { getByRole, queryByLabelText } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    expect(queryByLabelText('Allow the hub to control the camera')).toBeNull();
  });

  it('has no Redis address to edit: the connection comes from signing in', async () => {
    const { getByRole, queryByLabelText, queryByRole } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    expect(queryByLabelText('Redis URL')).toBeNull();
    expect(queryByRole('button', { name: 'Test Redis' })).toBeNull();
  });
});
