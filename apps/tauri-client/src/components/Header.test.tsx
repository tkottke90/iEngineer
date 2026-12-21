import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { Header } from './Header.js';

beforeEach(cleanup);

const tauri = vi.hoisted(() => ({ account: { state: 'signedIn' } as unknown }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string) => {
    switch (cmd) {
      case 'get_iracing_status':
        return Promise.resolve('Connected');
      case 'get_publisher_status':
        return Promise.resolve({
          state: 'connected',
          redisTarget: '',
          lastError: null,
          attempt: 0,
          sinceMs: 0,
        });
      case 'get_config':
        return Promise.resolve({ camera_control_enabled: true });
      case 'account_status':
        return Promise.resolve(tauri.account);
      default:
        return Promise.resolve(null);
    }
  },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

describe('Header', () => {
  it('marks the current page and navigates', async () => {
    const onNavigate = vi.fn();
    const view = render(<Header page="live" onNavigate={onNavigate} />);
    await act(async () => {});
    expect(view.getByText('Status').getAttribute('aria-current')).toBe('page');
    fireEvent.click(view.getByText('Settings'));
    expect(onNavigate).toHaveBeenCalledWith('settings');
  });

  it('lights the tags for iRacing, the hub and the camera', async () => {
    tauri.account = { state: 'signedIn' };
    const view = render(<Header page="live" onNavigate={() => {}} />);
    await act(async () => {});
    const states = [...view.container.querySelectorAll('.ht-tag')].map(
      (t) => `${t.textContent}:${t.getAttribute('data-state')}`,
    );
    expect(states).toEqual(['iRacing:on', 'Hub:on', 'Camera on:on']);
  });

  it('turns the hub tag red when the versions do not match', async () => {
    tauri.account = { state: 'versionMismatch', serverVersion: '1.4.2', clientVersion: '2.0.0' };
    const view = render(<Header page="live" onNavigate={() => {}} />);
    await act(async () => {});
    const hub = view.getByText('Hub: not sending');
    expect(hub.getAttribute('data-state')).toBe('alert');
  });
});
