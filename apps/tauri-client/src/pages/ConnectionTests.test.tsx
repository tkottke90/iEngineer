import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup } from '@testing-library/preact';
import { Setup, validateRedisUrl } from './Setup.js';

// No Vitest globals in this project → testing-library's auto-cleanup does not
// register; without this, renders accumulate across tests.
beforeEach(cleanup);

const invokeMock = vi.hoisted(() =>
  vi.fn((cmd: string, _args?: unknown) => {
    switch (cmd) {
      case 'get_config':
        return Promise.resolve({
          redis_url: 'redis://localhost:6379',
          client_id: 'c1',
          camera_control_enabled: false,
          camera_refuse_while_driving: true,
          server_url: 'https://iengineer.example',
        });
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

  it('Test Redis shows a visible result after clicking', async () => {
    const { getByRole, getByTestId } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Test Redis' }));
    fireEvent.click(getByRole('button', { name: 'Test Redis' }));
    await waitFor(() => {
      expect(getByTestId('test-result-redis').textContent).toContain('✓');
    });
  });

  it('Save sends the config unchanged apart from edits (client id preserved)', async () => {
    const { getByRole } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    fireEvent.click(getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('save_config', {
        config: {
          redis_url: 'redis://localhost:6379',
          client_id: 'c1',
          camera_control_enabled: false,
          camera_refuse_while_driving: true,
          server_url: 'https://iengineer.example',
        },
      }),
    );
  });

  it('camera control is off by default and the opt-in is saved', async () => {
    const { getByRole, getByLabelText } = render(<Setup initialTab="connection" />);
    await waitFor(() => getByRole('button', { name: 'Save' }));
    const enable = getByLabelText('Allow the hub to control the camera') as HTMLInputElement;
    const guard = getByLabelText('Refuse while I am in the car') as HTMLInputElement;
    expect(enable.checked).toBe(false);
    expect(guard.disabled).toBe(true);
    fireEvent.click(enable);
    await waitFor(() => expect(guard.disabled).toBe(false));
    fireEvent.click(getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('save_config', {
        config: expect.objectContaining({
          camera_control_enabled: true,
          camera_refuse_while_driving: true,
        }),
      }),
    );
  });

  it('validates the Redis URL', () => {
    expect(validateRedisUrl('redis://host:6379')).toBeNull();
    expect(validateRedisUrl('rediss://host:6380')).toBeNull();
    expect(validateRedisUrl('')).toMatch(/required/);
    expect(validateRedisUrl('http://host')).toMatch(/redis:\/\//);
  });
});
