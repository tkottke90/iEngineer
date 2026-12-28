import type { LiveScope, RaceState, TeamReport } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_MS, TeamReportModel } from '@/models/team-report.model';
import type { TeamReportApi } from '@/services/team-report.service';
import { InsightsDrawer } from './insights-drawer';

const SCOPE: LiveScope = { sessionKey: '902:0', carIdx: 7, isAdmin: false };
const car = {
  carIdx: 7,
  carNumber: '23',
  teamName: 'Apex',
  carClassId: 1,
  classPosition: 2,
  lapCompleted: 10,
  lapDistPct: 0.5,
  bestLapTime: 99,
  paceAvg: 100,
  status: 'racing',
  driversSeen: 3,
  startPosition: null,
};
const RACE = signal({
  hero: car,
  field: { 7: car },
  session: { sessionType: 'Race', lapsRemaining: 10, timeRemaining: null },
} as unknown as RaceState);

const driver = {
  driverId: '1',
  name: 'Ann',
  laps: 30,
  paceLaps: 28,
  avg: 101.8,
  stddev: 0.62,
  best: 100.6,
  incidents: 7,
  stints: [4, 3],
  needed: 0,
  warning: false,
  optedOut: false,
};
const REPORT: TeamReport = {
  sessionKey: '902:0',
  carIdx: 7,
  race: true,
  laps: 40,
  projectedLaps: 640,
  unrecordedLaps: 0,
  fairShare: { laps: 40, driverCount: 4, source: 'seen' },
  incidents: {
    total: 14,
    unassigned: 0,
    limits: { firstAt: 17, everyN: 8, dqAt: null },
    next: { kind: 'drive_through', at: 17, toGo: 3, warning: true },
    disqualified: false,
  },
  drivers: [
    driver,
    {
      ...driver,
      driverId: '2',
      name: 'Bo',
      laps: 0,
      stints: [],
      avg: null,
      stddev: null,
      best: null,
      incidents: 0,
      needed: 40,
      warning: true,
    },
  ],
};

describe('InsightsDrawer', () => {
  const host = document.createElement('div');
  const report = vi.fn<TeamReportApi['report']>();
  const saveLimits = vi.fn<TeamReportApi['saveLimits']>();
  const onClose = vi.fn();
  let model: TeamReportModel;

  const flush = async () => {
    for (let i = 0; i < 4; i++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
  };
  const mount = async (scope: LiveScope | null = SCOPE, open = true) => {
    act(() =>
      render(
        <InsightsDrawer open={open} onClose={onClose} scope={scope} race={RACE} model={model} />,
        host,
      ),
    );
    await flush();
  };
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const click = async (label: string) => {
    act(() => button(label).click());
    await flush();
  };
  const type = (name: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    input.value = value;
    act(() => {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.append(host);
    report.mockReset().mockResolvedValue(REPORT);
    saveLimits.mockReset().mockResolvedValue({ limits: null });
    onClose.mockReset();
    model = new TeamReportModel({ report, saveLimits });
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
    vi.useRealTimers();
  });

  it('shows the team’s contribution and risk for the followed car', async () => {
    await mount();

    expect(report).toHaveBeenCalledWith('902:0', 7);
    expect(host.textContent).toContain('Following #23 Apex');
    expect(host.textContent).toContain('drive-through at 17x (3 to go)');
    expect(host.textContent).toContain('Fair share: 40 laps each (4 drivers, estimate');
    expect(host.textContent).toContain('needs 40');
  });

  it('shows each driver, with unknowns as dashes', async () => {
    await mount();
    await click('Drivers');

    const table = host.querySelector('table[aria-label="Driver performance"]')!;
    expect(table.textContent).toContain('1:41.8');
    expect(table.textContent).toContain('3.5x (4 · 3)');
    // Bo has no lap and no stint.
    expect(table.textContent).not.toContain('Bo');
  });

  it('shows the class from the live race, without the report', async () => {
    report.mockRejectedValue(new Error('503'));
    await mount();
    await click('Class');

    const table = host.querySelector('table[aria-label="Class comparison"]')!;
    expect(table.textContent).toContain('#23 Us');
    // The report's drivers-seen count comes from the live race too.
    expect(table.textContent).toContain('Seen');
    expect(table.textContent).toContain('1:40.0');
  });

  it('refreshes while open, keeps the last result on failure, and stops when shut', async () => {
    await mount();
    report.mockRejectedValue(new Error('503'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REFRESH_MS);
    });
    await flush();

    expect(host.textContent).toContain('showing the last result');
    expect(host.textContent).toContain('Ann');

    await mount(SCOPE, false);
    const calls = report.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REFRESH_MS * 3);
    });
    expect(report).toHaveBeenCalledTimes(calls);
  });

  it('drops the old figures when the followed car changes', async () => {
    await mount();
    report.mockReturnValue(new Promise(() => {}));
    await mount({ ...SCOPE, carIdx: 9 });

    expect(report).toHaveBeenLastCalledWith('902:0', 9);
    expect(host.textContent).toContain('Loading…');
  });

  it('checks and saves the drive-through limits', async () => {
    await mount();
    await click('Drive-through limits');
    type('dqAt', '10');
    await click('Save');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('above the first');
    expect(saveLimits).not.toHaveBeenCalled();

    type('dqAt', '40');
    await click('Save');
    expect(saveLimits).toHaveBeenCalledWith('902:0', {
      carIdx: 7,
      firstAt: 17,
      everyN: 8,
      dqAt: 40,
    });
    expect(host.querySelector('form')).toBeNull();
  });

  it('says when there is no live session, and closes on Escape and ✕', async () => {
    await mount(null);
    expect(host.textContent).toContain('No live session');
    expect(report).not.toHaveBeenCalled();

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    act(() =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Close insights"]')!.click(),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
