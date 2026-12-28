import type {
  LapRecord,
  SessionEarlierLaps,
  LiveScope,
  SessionLap,
  SessionLaps,
  StrategySnapshot,
} from '@iracing-engineer/types';
import { signal, type Signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { LapHistoryModel } from '@/models/lap-history.model';
import { ApiError } from '@/services/api';
import { LapHistory } from './lap-history';

const SCOPE: LiveScope = { sessionKey: '90000001:0', carIdx: 12, isAdmin: false };

const lap = (n: number, over: Partial<SessionLap> = {}): SessionLap => ({
  lap: n,
  lapTime: 125.24,
  fuelUsed: 3.1,
  validForPace: true,
  validForFuel: true,
  exclusions: [],
  driverId: '900001',
  ...over,
});

/** Jordan's stint 1 (laps 1–3, the first an out lap), Alex's stint 2 from lap 4, still open. */
const SESSION: SessionLaps = {
  sessionKey: SCOPE.sessionKey,
  carIdx: 12,
  stints: [
    { stintNo: 1, driverId: '900001', driverName: 'Jordan Hayes', startLap: 1, endLap: 3 },
    { stintNo: 2, driverId: '900002', driverName: 'Alex Moreau', startLap: 4, endLap: null },
  ],
  laps: [
    lap(1, {
      lapTime: 131,
      fuelUsed: null,
      validForPace: false,
      validForFuel: false,
      exclusions: ['out_lap', 'pit_road'],
    }),
    lap(2, { lapTime: 125 }),
    lap(3, { lapTime: 126, fuelUsed: 3.3 }),
    lap(4, { lapTime: 129, validForPace: false, exclusions: ['outlier'], driverId: '900002' }),
  ],
};

const strategyWith = (laps: LapRecord[] = []): StrategySnapshot =>
  ({
    sessionKey: SCOPE.sessionKey,
    laps,
    lapStats: { last: 129, best: 125, average: 125.5, trendPerLap: -0.12, validCount: 9 },
  }) as unknown as StrategySnapshot;

const record = (n: number): LapRecord => ({
  sessionKey: SCOPE.sessionKey,
  lap: n,
  lapTime: 124.6,
  fuelStart: 40,
  fuelEnd: 37,
  fuelUsed: 3,
  validForFuel: true,
  validForPace: true,
  exclusions: [],
  completedAt: 0,
});

describe('LapHistory', () => {
  const host = document.createElement('div');
  document.body.append(host);
  let stop: (() => void) | undefined;

  afterEach(() => {
    act(() => render(null, host));
    stop?.();
  });

  async function mount(
    opts: {
      fetchLaps?: () => Promise<SessionLaps>;
      fetchEarlier?: () => Promise<SessionEarlierLaps>;
      scope?: LiveScope | null;
      strategy?: StrategySnapshot | null;
    } = {},
  ) {
    const scope = signal<LiveScope | null>(opts.scope === undefined ? SCOPE : opts.scope);
    const strategy: Signal<StrategySnapshot | null> = signal(
      opts.strategy === undefined ? strategyWith() : opts.strategy,
    );
    const model = new LapHistoryModel({
      scope,
      connection: signal('open'),
      heroStint: signal(null),
      strategy,
      fetchLaps: opts.fetchLaps ?? (() => Promise.resolve(SESSION)),
      fetchEarlier: opts.fetchEarlier ?? (() => Promise.resolve({ sessions: [], pending: false })),
    });
    stop = model.start();
    model.shown.value = true;
    await act(async () => {
      render(<LapHistory model={model} strategy={strategy} scope={scope} />, host);
    });
    return { model, strategy };
  }

  const text = () => host.textContent ?? '';
  const groups = () => [...host.querySelectorAll('details')];
  const summaries = () => groups().map((d) => d.querySelector('summary')!.textContent);
  const rowOf = (n: number) =>
    [...host.querySelectorAll('tbody tr')].find((r) =>
      r.querySelector('th')!.textContent!.startsWith(`${n},`),
    )!;

  const EARLIER: SessionEarlierLaps = {
    pending: false,
    sessions: [
      { ...SESSION, sessionKey: '90000001:1', sessionNum: 1, sessionType: 'Open Qualify' },
      { ...SESSION, sessionKey: '90000001:0', sessionNum: 0, sessionType: null },
    ],
  };
  const earlierSections = () =>
    [...host.querySelectorAll('details')].filter((d) => d.querySelector('details'));

  it('lists earlier sessions closed, under the current laps, naming an untyped one by number', async () => {
    await mount({ fetchEarlier: () => Promise.resolve(EARLIER) });

    expect(earlierSections().map((d) => d.querySelector('summary')!.textContent)).toEqual([
      'Open Qualify 4 laps',
      'Session 1 4 laps',
    ]);
    expect(earlierSections().map((d) => d.open)).toEqual([false, false]);
  });

  it('shows earlier sessions before the current one has a lap', async () => {
    await mount({
      fetchLaps: () => Promise.resolve({ ...SESSION, stints: [], laps: [] }),
      fetchEarlier: () => Promise.resolve(EARLIER),
    });

    expect(text()).toContain('No completed laps yet.');
    expect(earlierSections()).toHaveLength(2);
  });

  it('keeps the current laps when earlier sessions cannot be read', async () => {
    await mount({ fetchEarlier: () => Promise.reject(new ApiError(503, 'Unavailable')) });

    expect(text()).toContain('Earlier sessions unavailable, retrying.');
    expect(text()).toContain('Jordan Hayes');
  });

  it('asks for the followed car with no car to follow', async () => {
    await mount({ scope: null });

    expect(text()).toBe('Follow your car to see its laps.');
  });

  it('says laps are for your car when the server refuses another', async () => {
    await mount({ fetchLaps: () => Promise.reject(new ApiError(404, 'Not Found')) });

    expect(text()).toBe('Laps are shown for your car.');
  });

  it('says it is loading until the first answer', async () => {
    await mount({ fetchLaps: () => new Promise(() => {}) });

    expect(text()).toBe('Loading laps…');
  });

  it('shows the live laps while the first answer is on its way', async () => {
    await mount({
      fetchLaps: () => new Promise(() => {}),
      strategy: strategyWith([record(7), record(8)]),
    });

    expect(groups()).toHaveLength(1);
    expect([...host.querySelectorAll('tbody th')].map((th) => th.firstChild?.textContent)).toEqual([
      '8',
      '7',
    ]);
  });

  it('says there are no laps yet once the server has none', async () => {
    await mount({ fetchLaps: () => Promise.resolve({ ...SESSION, stints: [], laps: [] }) });

    expect(text()).toBe('No completed laps yet.');
  });

  it('says older laps are unavailable when the server cannot be read', async () => {
    await mount({ fetchLaps: () => Promise.reject(new TypeError('Failed to fetch')) });

    expect(text()).toBe('Older laps unavailable, retrying.');
  });

  it('keeps showing the live laps, with a note, when the server cannot be read', async () => {
    await mount({
      fetchLaps: () => Promise.reject(new TypeError('Failed to fetch')),
      strategy: strategyWith([record(7)]),
    });

    expect(text()).toContain('Older laps unavailable, retrying.');
    expect(groups()).toHaveLength(1);
  });

  it('sums up the pace above the stints', async () => {
    await mount();

    expect(host.querySelector('p')!.textContent).toBe(
      'Avg 2:05.5 · 9 clean laps · Trend 0.12 s/lap faster',
    );
  });

  it('leaves the summary out without a strategy', async () => {
    await mount({ strategy: null });

    expect(text()).not.toContain('Avg');
    expect(groups()).toHaveLength(2);
  });

  it('lists the stints newest first, each with its driver, laps and averages, only the newest open', async () => {
    await mount();

    expect(summaries()).toEqual([
      'Stint 2 · Alex Moreau · from lap 4 avg — · 3.10 L/lap',
      'Stint 1 · Jordan Hayes · laps 1–3 avg 2:05.5 · 3.20 L/lap',
    ]);
    expect(groups().map((d) => d.open)).toEqual([true, false]);
  });

  it('dims what does not count, says why, and tells screen readers what counts', async () => {
    await mount();

    const out = rowOf(1);
    const cells = [...out.querySelectorAll('td')];
    expect(cells.map((td) => td.textContent)).toEqual(['2:11.0', '—', 'out lap']);
    expect(cells[0].className).toContain('opacity-60');
    expect(cells[1].className).toContain('opacity-60');
    expect(out.querySelector('.sr-only')!.textContent).toBe(', not counted');

    const counted = rowOf(2);
    expect([...counted.querySelectorAll('td')].map((td) => td.className)).not.toContain(
      expect.stringContaining('opacity-60'),
    );
    expect(counted.querySelector('.sr-only')!.textContent).toBe(', counts for pace and fuel');

    const outlier = rowOf(4);
    expect(outlier.querySelector('td')!.className).toContain('opacity-60');
    expect(outlier.querySelector('.sr-only')!.textContent).toBe(', counts for fuel only');
  });

  it('remembers a stint the user opens', async () => {
    const { model } = await mount();
    const older = groups()[1];

    await act(async () => {
      older.open = true;
      older.dispatchEvent(new Event('toggle'));
    });

    expect(model.expanded.value.get(1)).toBe(true);
    expect(groups()[1].open).toBe(true);
  });

  it('adds a live lap to the newest stint as soon as it completes', async () => {
    const { strategy } = await mount();

    await act(async () => {
      strategy.value = strategyWith([record(5)]);
    });

    const newest = groups()[0];
    expect(newest.querySelector('summary')!.textContent).toContain('Stint 2');
    expect(
      [...newest.querySelectorAll('tbody th')].map((th) => th.firstChild?.textContent),
    ).toEqual(['5', '4']);
  });
});
