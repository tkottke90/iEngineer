import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent } from '@testing-library/preact';
import { invoke } from '@tauri-apps/api/core';
import { Replay, formatClock } from './Replay.js';

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const summary = {
  fileName: 'daytona.ibt',
  trackName: 'daytona 2007 road',
  carName: 'Porsche 911 GT3 R',
  sessionType: 'Race',
  durationS: 7200,
  tickRate: 60,
  records: 432000,
  missingUseful: ['PitSvFlags'],
};
const signedIn = {
  state: 'signedIn',
  displayName: 'Jane Doe',
  redisTarget: 'hub:6379 as client-c1',
};
const idle = { state: 'idle', summary: null, positionS: 0, durationS: 0, speed: 1, error: null };

let status: unknown = idle;
let handlers: Record<string, (args?: Record<string, unknown>) => unknown> = {};

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

function setup(overrides: typeof handlers = {}, current: unknown = idle) {
  status = current;
  handlers = {
    get_replay_status: () => status,
    account_status: () => signedIn,
    replay_pick_file: () => '/tmp/daytona.ibt',
    replay_inspect: () => summary,
    replay_start: () => undefined,
    ...overrides,
  };
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const h = handlers[cmd];
    if (!h) return null;
    const out = h(args as Record<string, unknown>);
    if (out instanceof Error) throw out.message;
    return out;
  });
}

describe('Replay page', () => {
  it('formats clock times', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(7200)).toBe('2:00:00');
  });

  it('describes the chosen file and warns about what it lacks', async () => {
    setup();
    const { findByText, findByTestId } = render(<Replay />);
    fireEvent.click(await findByText('Choose file…'));
    const table = await findByTestId('replay-summary');
    expect(table.textContent).toContain('daytona 2007 road');
    expect(table.textContent).toContain('2:00:00');
    expect((await findByTestId('replay-missing')).textContent).toContain('PitSvFlags');
  });

  it('asks before publishing and names where it publishes', async () => {
    setup();
    const { findByText, getByText, findByTestId, queryByTestId } = render(<Replay />);
    fireEvent.click(await findByText('Choose file…'));
    await findByTestId('replay-summary');
    fireEvent.click(getByText('Start replay'));
    expect((await findByTestId('replay-confirm')).textContent).toContain('hub:6379 as client-c1');
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === 'replay_start')).toBe(false);

    fireEvent.click(getByText('Cancel'));
    expect(queryByTestId('replay-confirm')).toBeNull();

    fireEvent.click(getByText('Start replay'));
    fireEvent.click(getByText('Publish'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('replay_start', { path: '/tmp/daytona.ibt' }),
    );
  });

  it('shows a bad file as a plain message and offers no start', async () => {
    setup({
      replay_inspect: () => new Error('This does not look like an iRacing telemetry (.ibt) file.'),
    });
    const { findByText, findByTestId, queryByText } = render(<Replay />);
    fireEvent.click(await findByText('Choose file…'));
    expect((await findByTestId('replay-error')).textContent).toContain('does not look like');
    expect(queryByText('Start replay')).toBeNull();
  });

  it('shows why a start was refused', async () => {
    setup({ replay_start: () => new Error('iRacing is running. Close it first.') });
    const { findByText, getByText, findByTestId } = render(<Replay />);
    fireEvent.click(await findByText('Choose file…'));
    await findByTestId('replay-summary');
    fireEvent.click(getByText('Start replay'));
    fireEvent.click(getByText('Publish'));
    expect((await findByTestId('replay-error')).textContent).toContain('iRacing is running');
  });

  it('a cancelled picker does nothing', async () => {
    setup({ replay_pick_file: () => null });
    const { findByText, queryByTestId } = render(<Replay />);
    fireEvent.click(await findByText('Choose file…'));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('replay_pick_file'));
    expect(queryByTestId('replay-summary')).toBeNull();
    expect(queryByTestId('replay-error')).toBeNull();
  });

  it('controls a running replay', async () => {
    const playing = {
      state: 'playing',
      summary,
      positionS: 75,
      durationS: 7200,
      speed: 1,
      error: null,
    };
    setup(
      {
        replay_pause: () => undefined,
        replay_stop: () => undefined,
        replay_set_speed: () => undefined,
      },
      playing,
    );
    const { getByText, findByTestId } = render(<Replay />);
    expect((await findByTestId('replay-state')).textContent).toContain('1:15 / 2:00:00');

    fireEvent.click(getByText('Pause'));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('replay_pause', undefined));
    fireEvent.change(await findByTestId('replay-speed'), { target: { value: '10' } });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('replay_set_speed', { speed: 10 }));
    fireEvent.click(getByText('Stop'));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('replay_stop', undefined));
  });

  it('says why a replay stopped by itself', async () => {
    setup({}, { ...idle, error: 'iRacing started, so the replay was stopped.' });
    const { findByTestId } = render(<Replay />);
    expect((await findByTestId('replay-stop-reason')).textContent).toContain('iRacing started');
  });

  it('asks to sign in before a replay while signed out', async () => {
    setup({ account_status: () => ({ state: 'signedOut', message: null }) });
    const { findByTestId, queryByText } = render(<Replay />);
    expect((await findByTestId('replay-sign-in')).textContent).toBe(
      'Sign in under Settings → Connection to publish a replay.',
    );
    expect(queryByText('Choose file…')).toBeNull();
  });

  it('says a replay has nowhere to go when the server gave no Redis address', async () => {
    setup({ account_status: () => ({ ...signedIn, redisTarget: null }) });
    const { findByTestId, queryByText } = render(<Replay />);
    expect((await findByTestId('replay-sign-in')).textContent).toContain(
      'The server has no Redis address for clients',
    );
    expect(queryByText('Choose file…')).toBeNull();
  });
});
