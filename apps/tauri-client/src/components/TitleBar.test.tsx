import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { TitleBar } from './TitleBar.js';

beforeEach(cleanup);

const win = vi.hoisted(() => ({
  minimize: vi.fn(() => Promise.resolve()),
  toggleMaximize: vi.fn(() => Promise.resolve()),
  close: vi.fn(() => Promise.resolve()),
  isMaximized: vi.fn(() => Promise.resolve(false)),
  onResized: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => win }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: () => Promise.resolve('1.0.0') }));
const invoke = vi.hoisted(() => vi.fn(() => Promise.resolve({ state: 'upToDate' })));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

describe('TitleBar', () => {
  it('shows the app version next to the title', async () => {
    const view = render(<TitleBar />);
    await act(async () => {});
    expect(view.container.textContent).toContain('iEngineer');
    expect(view.container.textContent).toContain('v1.0.0');
  });

  it('minimizes, toggles maximize and closes through the window API', async () => {
    const view = render(<TitleBar />);
    await act(async () => {});
    fireEvent.click(view.getByLabelText('Minimize'));
    fireEvent.click(view.getByLabelText('Maximize'));
    fireEvent.click(view.getByLabelText('Close'));
    expect(win.minimize).toHaveBeenCalled();
    expect(win.toggleMaximize).toHaveBeenCalled();
    expect(win.close).toHaveBeenCalled();
  });

  it('is a drag region, but its buttons are not', async () => {
    const view = render(<TitleBar />);
    await act(async () => {});
    expect(view.container.firstElementChild?.hasAttribute('data-tauri-drag-region')).toBe(true);
    expect(view.getByLabelText('Close').hasAttribute('data-tauri-drag-region')).toBe(false);
  });

  it('opens the documentation', async () => {
    const view = render(<TitleBar />);
    await act(async () => {});
    fireEvent.click(view.getByText('Docs'));
    expect(invoke).toHaveBeenCalledWith('open_docs');
  });

  it('offers Restore while the window is maximized', async () => {
    win.isMaximized.mockResolvedValueOnce(true);
    const view = render(<TitleBar />);
    await act(async () => {});
    expect(view.getByLabelText('Restore')).toBeTruthy();
  });
});
