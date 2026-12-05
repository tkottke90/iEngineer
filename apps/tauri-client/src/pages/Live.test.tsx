import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/preact';
import { Live, publisherLabel } from './Live.js';

beforeEach(cleanup);

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn((cmd: string) => {
    switch (cmd) {
      case 'get_iracing_status':
        return Promise.resolve('Disconnected');
      case 'get_publisher_status':
        return Promise.resolve({
          state: 'backoff',
          redisUrl: 'redis://x:6379',
          lastError: 'connection refused',
          attempt: 3,
          sinceMs: 0,
        });
      case 'get_client_info':
        return Promise.resolve({ clientId: 'c1', platform: 'macos', cameraSupported: false });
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

  it('labels publisher states', () => {
    expect(publisherLabel(null)).toBe('Checking…');
    const base = { redisUrl: '', lastError: null, attempt: 0, sinceMs: 0 };
    expect(publisherLabel({ ...base, state: 'connected' })).toBe('Publishing');
    expect(publisherLabel({ ...base, state: 'connecting' })).toBe('Connecting…');
  });
});
