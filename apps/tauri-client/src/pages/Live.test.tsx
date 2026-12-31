import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent } from '@testing-library/preact';
import { invoke } from '@tauri-apps/api/core';
import { Live, publisherLabel } from './Live.js';

beforeEach(cleanup);

// Mutable per test; vi.mock factories are hoisted, so read them lazily.
let clientPlatform = 'macos';
let cameraSupported = false;
let cameraEnabled = false;
let session: Record<string, unknown> | null = null;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn((cmd: string) => {
    switch (cmd) {
      case 'get_iracing_status':
        return Promise.resolve('Disconnected');
      case 'get_publisher_status':
        return Promise.resolve({
          state: 'backoff',
          redisTarget: 'x:6379 as client-c1',
          lastError: 'connection refused',
          attempt: 3,
          sinceMs: 0,
        });
      case 'get_client_info':
        return Promise.resolve({ clientId: 'c1', platform: clientPlatform, cameraSupported });
      case 'get_config':
        return Promise.resolve({ camera_control_enabled: cameraEnabled });
      case 'get_session_data':
        return Promise.resolve(session);
      default:
        return Promise.resolve(null);
    }
  }),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

describe('Live view', () => {
  it('shows publisher retry state, last error and camera support', async () => {
    const { getByText, getByTestId } = render(<Live />);
    await waitFor(() => getByText(/Retrying \(attempt 3\)/));
    expect(getByText(/connection refused/)).toBeTruthy();
    await waitFor(() =>
      expect(getByTestId('camera-support').textContent).toContain('unavailable on macos'),
    );
  });

  it('says camera control is off until the user turns it on', async () => {
    clientPlatform = 'windows';
    cameraSupported = true;
    cameraEnabled = false;
    const off = render(<Live />);
    await waitFor(() => expect(off.getByTestId('camera-support').textContent).toContain('Off:'));
    cleanup();
    cameraEnabled = true;
    const on = render(<Live />);
    await waitFor(() =>
      expect(on.getByTestId('camera-support').textContent).toContain(
        'The hub can switch your camera.',
      ),
    );
    clientPlatform = 'macos';
    cameraSupported = false;
  });

  it('names the track as people know it, or by its id when iRacing gives no name', async () => {
    session = {
      track_name: 'spa 2024 up',
      track_display_name: 'Circuit de Spa-Francorchamps',
      session_type: 'Race',
      car_name: 'BMW M4 GT3',
    };
    const named = render(<Live />);
    await waitFor(() =>
      expect(named.getByTestId('live-session').textContent).toContain(
        'Circuit de Spa-Francorchamps',
      ),
    );
    cleanup();
    session = { ...session, track_display_name: null };
    const unnamed = render(<Live />);
    await waitFor(() =>
      expect(unnamed.getByTestId('live-session').textContent).toContain('spa 2024 up'),
    );
    session = null;
  });

  it('saves a camera switch as it is toggled', async () => {
    clientPlatform = 'windows';
    cameraSupported = true;
    cameraEnabled = false;
    const view = render(<Live />);
    const enable = (await view.findByLabelText(
      'Allow the hub to control the camera',
    )) as HTMLInputElement;
    expect((view.getByLabelText('Refuse while I am in the car') as HTMLInputElement).disabled).toBe(
      true,
    );
    fireEvent.click(enable);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_camera_control_enabled', { enabled: true }),
    );
    clientPlatform = 'macos';
    cameraSupported = false;
  });

  it('labels publisher states', () => {
    expect(publisherLabel(null)).toBe('Checking…');
    const base = { redisTarget: '', lastError: null, attempt: 0, sinceMs: 0 };
    expect(publisherLabel({ ...base, state: 'idle' })).toBe('Not signed in');
    const idle = { ...base, state: 'idle' };
    expect(publisherLabel(idle, { state: 'signedOut', message: null })).toBe('Not signed in');
    // Signed in, but nothing to send to: saying "not signed in" sends people to fix the wrong thing.
    expect(
      publisherLabel(idle, {
        state: 'versionMismatch',
        serverVersion: '2.0.0',
        clientVersion: '1.6.0',
      }),
    ).toBe('Not sending');
    expect(publisherLabel(idle, { state: 'signedIn', displayName: 'A', redisTarget: null })).toBe(
      'Not sending',
    );
    expect(publisherLabel({ ...base, state: 'connected' })).toBe('Publishing');
    expect(publisherLabel({ ...base, state: 'connecting' })).toBe('Connecting…');
  });

  it('names where the publisher sends telemetry', async () => {
    const view = render(<Live />);
    await waitFor(() =>
      expect(view.getByTestId('publisher-target').textContent).toBe(
        'Publishing to x:6379 as client-c1',
      ),
    );
  });
});
