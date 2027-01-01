import '@tkottke90/theme-hexagon-tactical';
import {
  NO_ACTUALS,
  type ActualPeriod,
  type ActualStop,
  type ScheduleActuals,
  type ScheduleForecast,
  type Suggestion,
} from '@iracing-engineer/types';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleSetup, type ScheduleSetupApi } from '@/models/schedule-setup.model';
import { WaysToAdjust } from '@/models/ways-to-adjust.model';
import { ApiError } from '@/services/api';
import { clock } from '@/routes/schedule/schedule.utils';
import { detail, forecast, group, member, NO_LINK } from '@/testing/schedules';
import { ScheduleView } from './schedule-view';

// A 6 h race of three 2 h slots from 12:00Z, 2 h 30 in: Tom drove slot 1, Ben is in slot 2 and running 6 min late.
const T0 = Date.parse('2027-01-23T12:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const NOW = T0 + 150 * 60_000;
const LINKED = { ...NO_LINK, state: 'linked' as const, sessionBase: '9001', carIdx: 7 };

const LIVE = detail({
  status: 'live',
  startsAt: at(0),
  link: LINKED,
  positions: [
    { slotNo: 1, role: 'driver', userId: 1 },
    { slotNo: 1, role: 'spotter', userId: 2 },
    { slotNo: 2, role: 'driver', userId: 2 },
    { slotNo: 2, role: 'spotter', userId: 1 },
    { slotNo: 3, role: 'driver', userId: 1 },
  ],
  lockedThrough: 2,
});

const RACE = forecast({
  basis: 'race',
  raceStart: at(0),
  raceEnd: { at: at(360), source: 'session' },
  lapTime: { workingMs: 106_000, source: 'observed', averageMs: 108_000 },
  projectedLaps: 200,
  slots: [
    {
      slotNo: 1,
      state: 'done',
      driverId: 1,
      spotterId: 2,
      plannedStart: at(0),
      start: at(0),
      end: at(120),
      diffMin: 0,
    },
    {
      slotNo: 2,
      state: 'running',
      driverId: 2,
      spotterId: 1,
      plannedStart: at(120),
      start: at(120),
      end: at(246),
      diffMin: 0,
    },
    {
      slotNo: 3,
      state: 'ahead',
      driverId: 1,
      spotterId: null,
      plannedStart: at(240),
      start: at(246),
      end: at(360),
      diffMin: 6,
    },
  ],
  nextTurn: { driverId: 1, slotNo: 3, start: at(246) },
  members: [
    { userId: 1, nextDrive: at(246), nextSpot: null },
    { userId: 2, nextDrive: null, nextSpot: null },
  ],
  plan: { ...forecast().plan, driftMin: 6 },
  fairShare: {
    value: 100,
    driverCount: 2,
    standIn: true,
    drivers: [
      {
        userId: 1,
        name: 'Tom',
        lapsNow: 68,
        projected: 132,
        needed: 32,
        availableH: 3.5,
        optedOut: false,
        warning: false,
      },
      {
        userId: 2,
        name: 'Ben',
        lapsNow: 17,
        projected: 68,
        needed: 83,
        availableH: 3.5,
        optedOut: false,
        warning: true,
      },
    ],
  },
});

const running = (over: Partial<ActualPeriod> = {}): ActualPeriod => ({
  slotNo: 2,
  driver: { userId: 2, name: 'Ben' },
  startedAt: at(120),
  endedAt: null,
  laps: 17,
  stintNos: [2],
  running: true,
  affectedByGap: false,
  spotter: { driver: null, manual: null },
  manual: {},
  stints: [],
  ...over,
});

const inPits: ActualStop = {
  lap: 85,
  enteredAt: new Date(NOW - 72_000).toISOString(),
  exitedAt: null,
  durationS: 72,
  kind: 'ordinary',
  repair: null,
  change: null,
  manual: null,
};

const ACTUALS: ScheduleActuals = {
  ...NO_ACTUALS,
  session: '9001:2',
  currentDriver: { userId: 2, name: 'Ben' },
  periods: [running()],
};

describe('ScheduleView', () => {
  let host: HTMLDivElement;
  let api: ScheduleSetupApi;

  beforeEach(() => {
    ways = [];
    host = document.createElement('div');
    document.body.append(host);
    api = {
      getSchedule: vi.fn().mockResolvedValue(LIVE),
      updateSchedule: vi.fn(),
      setScheduleStatus: vi.fn(),
      removeScheduleMember: vi.fn(),
      copySchedule: vi.fn(),
      deleteSchedule: vi.fn(),
      listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
      setSchedulePosition: vi.fn(),
      updateMyScheduleSettings: vi.fn(),
      undoScheduleChange: vi.fn(),
      restoreSchedulePositions: vi.fn(),
      applySchedulePlan: vi.fn(),
      replanSchedule: vi.fn(),
      listLinkSessions: vi.fn(),
      linkSchedule: vi.fn(),
      unlinkSchedule: vi.fn(),
      goLiveSchedule: vi.fn(),
      endScheduleRace: vi.fn(),
      getScheduleActuals: vi.fn().mockResolvedValue(ACTUALS),
      getScheduleForecast: vi.fn().mockResolvedValue(RACE),
      setScheduleCorrection: vi.fn(),
      removeScheduleCorrection: vi.fn(),
      setSchedulePin: vi.fn(),
      getScheduleAlerts: vi.fn(),
      setScheduleChannel: vi.fn(),
    };
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  /** The ways to adjust the view offers while off plan; stubbed, so each test says what they are. */
  let ways: Suggestion[] = [];
  const mount = async (scheduleId: number | null = 4) => {
    const setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
    await act(async () => {
      render(
        <ScheduleView
          scheduleId={scheduleId}
          setupFor={() => setup}
          adjustFor={(s) =>
            new WaysToAdjust(
              s,
              () => ways,
              () => NOW,
            )
          }
          clock={() => NOW}
        />,
        host,
      );
    });
    // The load's fetches: the schedule, then its history, actuals and forecast.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return setup;
  };
  const section = (label: string) => host.querySelector(`section[aria-label="${label}"]`);
  const text = (label: string) => section(label)?.textContent ?? '';
  const withForecast = (over: Partial<ScheduleForecast>) => {
    api.getScheduleForecast = vi.fn().mockResolvedValue({ ...RACE, ...over });
  };
  /** The left-hand column's panels, in document order. */
  const order = () =>
    [...host.querySelectorAll('section[aria-label]')]
      // The slot list's title names a previewed way.
      .map((s) =>
        s.getAttribute('aria-label')!.startsWith('Slots') ? 'Slots' : s.getAttribute('aria-label'),
      )
      .filter((l) =>
        ['Now', 'Next', 'Incident', 'Plan vs forecast', 'Ways to adjust', 'Slots'].includes(l!),
      );
  const contact = {
    startedAt: at(140),
    endedAt: null as string | null,
    costS: 300,
    trigger: 'contact' as const,
    stint: { no: 2, minutesIn: 20, lap: 10 },
    tow: null,
    repair: null,
    expectedBackAt: null,
  };

  it('says there is no Live schedule, and leads to the list', async () => {
    await mount(null);
    expect(text('Schedule')).toContain('No Live schedule.');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/schedule');
  });

  it('shows why the schedule did not load, and tries again', async () => {
    api.getSchedule = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(404, 'Not Found', 'not_found', 'No such schedule'))
      .mockResolvedValue(LIVE);
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('No such schedule');
    await act(async () => {
      [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(host.querySelector('h2')?.textContent).toBe('Daytona 24');
  });

  describe('the race strip', () => {
    it('says on plan, how far behind, the time left beside the race clock, and the laps', async () => {
      await mount();
      const strip = text('Race state');
      expect(strip).toContain('On plan');
      expect(strip).toContain('Behind plan +6 min');
      expect(strip).toContain('3:30:00 left · race clock 2:30:00');
      expect(strip).toContain('~200 laps · 1:46.0 observed');
      expect(strip).toContain(`${clock(new Date(NOW).toISOString())} local`);
    });

    it('says off plan', async () => {
      withForecast({ plan: { ...RACE.plan, state: 'off', since: at(140) } });
      await mount();
      expect(text('Race state')).toContain('Off plan');
    });

    it('waits for the race before a Race session, counting down to the start', async () => {
      withForecast({ basis: 'plan', raceStart: at(180) });
      await mount();
      expect(text('Race state')).toContain('Waiting for the race');
      expect(text('Race state')).toContain(`Starts ${clock(at(180))} · in 30 min`);
    });

    it('says the race ended, with the clock stopped at its end', async () => {
      api.getSchedule = vi.fn().mockResolvedValue({ ...LIVE, status: 'completed' });
      await mount();
      expect(text('Race state')).toContain('Race ended');
      expect(text('Race state')).toContain('Race clock 6:00:00');
    });

    it('says when there is no forecast yet', async () => {
      api.getScheduleForecast = vi.fn().mockRejectedValue(new Error('down'));
      await mount();
      expect(text('Race state')).toContain('No forecast yet.');
      expect(text('Now')).toContain('No forecast yet.');
    });
  });

  describe('now and next', () => {
    it('names who is in the car, their stint and when they hand over', async () => {
      await mount();
      const now = text('Now');
      expect(now).toContain('Slot 2');
      expect(now).toContain('Ben');
      expect(now).toContain('17 laps in this stint');
      expect(now).toContain(`Hands over ${clock(at(246))} · +6 min vs plan`);
      expect(now).not.toContain('In the pits');
    });

    it('counts a stop under way, and says when nobody is confirmed in the car', async () => {
      api.getScheduleActuals = vi
        .fn()
        .mockResolvedValue({ ...ACTUALS, currentDriver: 'unconfirmed', stops: [inPits] });
      await mount();
      expect(text('Now')).toContain('Nobody confirmed in the car');
      expect(text('Now')).toContain('In the pits · 1:12');
    });

    it('names the next turn, when it starts, and the planned start it moved from', async () => {
      await mount();
      const next = text('Next');
      expect(next).toContain('Slot 3');
      expect(next).toContain('Tom');
      expect(next).toContain(`Starts ${clock(at(246))} · in 1 h 36 min`);
      expect(next).toContain(`Planned ${clock(at(240))} (+6 min)`);
    });
  });

  describe('you', () => {
    it("shows the viewer's next turns and laps against the fair share", async () => {
      await mount();
      const you = text('You');
      expect(you).toContain(`Next drive${clock(at(246))} · in 1 h 36 min`);
      expect(you).toContain('Next spotNone ahead');
      expect(you).toContain('68 done · 132 projected of a fair share of 100');
      expect(you).toContain('No warnings for you.');
    });

    it('is not shown to a viewer who is not on the roster', async () => {
      api.getSchedule = vi.fn().mockResolvedValue({ ...LIVE, you: 99 });
      await mount();
      expect(section('You')).toBe(null);
    });
  });

  it("lists the team's laps against the fair share, with who is below it and who opted out", async () => {
    const eric = {
      userId: 3,
      name: 'Eric',
      lapsNow: 0,
      projected: 0,
      needed: 0,
      availableH: 0,
      optedOut: true,
      warning: false,
    };
    withForecast({ fairShare: { ...RACE.fairShare, drivers: [...RACE.fairShare.drivers, eric] } });
    api.getSchedule = vi.fn().mockResolvedValue({
      ...LIVE,
      members: [...LIVE.members, member({ userId: 3, name: 'Eric', colour: '#22d3ee' })],
    });
    await mount();
    const rows = [...(section('Team totals')?.querySelectorAll('tbody tr') ?? [])].map(
      (r) => r.textContent,
    );
    expect(rows).toEqual(['Tom6832132 / 100', 'Ben1783⚠ 68 / 100', 'Eric · opted out0–0 / –']);
  });

  it('lists the newest changes with Undo, as on the schedule page', async () => {
    api.listScheduleChanges = vi.fn().mockResolvedValue({
      groups: Array.from({ length: 7 }, (_, i) => group(String(20 - i))),
      next: null,
    });
    api.undoScheduleChange = vi.fn().mockResolvedValue(LIVE);
    await mount();
    expect(host.querySelectorAll('ul[aria-label="History"] > li')).toHaveLength(3);
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('ul[aria-label="History"] button')]
        .find((b) => b.textContent === 'Undo')!
        .click();
    });
    expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '20');
  });

  it('lists the stops, and opens one to set its kind', async () => {
    api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, stops: [inPits] });
    await mount();
    await act(async () => {
      (
        section('Race')?.querySelector('button[title="Correct this stop"]') as HTMLButtonElement
      ).click();
    });
    expect(host.querySelector(`dialog[aria-label="Stop at ${clock(inPits.enteredAt)}"]`)).not.toBe(
      null,
    );
  });

  describe('editing the plan in place', () => {
    const row = (n: number) => section('Slots')?.querySelector(`li[aria-label="Slot ${n}"]`);
    const edit = (n: number) =>
      [...(row(n)?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Edit') as
        | HTMLButtonElement
        | undefined;
    const block = (n: number) => host.querySelector(`[aria-label="Plan, slot ${n}"]`);
    const tap = async (el: Element | null | undefined) => {
      await act(async () => (el as HTMLButtonElement).click());
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    };
    const chip = (n: number, role: 'Driver' | 'Spotter', name: string) =>
      [...(host.querySelectorAll(`[aria-label="${role}, slot ${n}"] button`) ?? [])].find(
        (b) => b.getAttribute('aria-label') === name,
      );

    it('opens one slot at a time, with a button big enough to tap on a phone', async () => {
      await mount();
      expect(edit(3)?.className).toContain('min-h-10');
      await tap(edit(3));
      expect(block(3)).not.toBe(null);
      expect(edit(3)?.getAttribute('aria-expanded')).toBe('true');
      await tap(edit(2));
      expect(block(3)).toBe(null);
      expect(block(2)).not.toBe(null);
      await tap(edit(2));
      expect(block(2)).toBe(null);
    });

    it('sets a position at once, and says why when refused', async () => {
      let answer!: (value: unknown) => void;
      api.setSchedulePosition = vi
        .fn()
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        .mockRejectedValueOnce(new ApiError(409, 'Conflict', 'conflict', 'Slot 3 is locked'));
      await mount();
      await tap(edit(3));
      await act(async () => (chip(3, 'Driver', 'Ben') as HTMLButtonElement).click());
      expect(api.setSchedulePosition).toHaveBeenCalledWith(4, 3, 'driver', 2);
      expect(chip(3, 'Driver', 'Ben')?.getAttribute('aria-pressed')).toBe('true');
      await act(async () =>
        answer({
          positions: [...LIVE.positions, { slotNo: 3, role: 'driver', userId: 2 }],
          replaced: null,
        }),
      );
      await tap(chip(3, 'Spotter', 'Ben'));
      expect(section('Slots')?.querySelector('[role="alert"]')?.textContent).toBe(
        'Slot 3 is locked',
      );
    });

    it('pins a slot ahead', async () => {
      api.setSchedulePin = vi.fn().mockResolvedValue({ ...LIVE, pins: [3] });
      await mount();
      await tap(edit(3));
      await tap(
        [...(block(3)?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Pin'),
      );
      expect(vi.mocked(api.setSchedulePin).mock.calls[0]?.slice(0, 2)).toEqual([4, 3]);
    });

    it('shows a slot under way read-only, with Correct for what happened', async () => {
      await mount();
      await tap(edit(2));
      expect(block(2)?.querySelectorAll('[role="group"]')).toHaveLength(0);
      expect(block(2)?.textContent).toContain('Driver Ben');
      expect([...(block(2)?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
        'Correct',
      ]);
      await tap(block(2)?.querySelector('button'));
      expect(host.querySelector('dialog[aria-label="Correct slot 2"]')).not.toBe(null);
    });

    it('offers no Edit on a slot the plan does not have, or once completed', async () => {
      withForecast({
        slots: [
          ...RACE.slots,
          {
            slotNo: 4,
            state: 'added',
            driverId: null,
            spotterId: null,
            plannedStart: null,
            start: at(360),
            end: at(370),
            diffMin: null,
          },
        ],
      });
      await mount();
      expect(edit(3)).not.toBe(undefined);
      expect(edit(4)).toBe(undefined);
      act(() => render(null, host));
      api.getSchedule = vi
        .fn()
        .mockResolvedValue({ ...LIVE, can: { ...LIVE.can, setPosition: false } });
      await mount();
      expect(edit(3)).toBe(undefined);
    });
  });

  describe('plan vs forecast and the slots', () => {
    it('draws each slot on its row, the incident and a line at now', async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...ACTUALS,
        incidents: [
          {
            startedAt: at(140),
            endedAt: null,
            costS: 600,
            trigger: 'contact',
            stint: null,
            tow: null,
            repair: null,
            expectedBackAt: null,
          },
        ],
      });
      await mount();
      const svg = section('Plan vs forecast')?.querySelector('svg');
      expect(svg?.getAttribute('role')).toBe('img');
      expect(svg?.querySelectorAll('[data-row="plan"][data-slot]')).toHaveLength(3);
      // The running incident cuts slot 2 into the part before it and the part after: one sequence, no overlay.
      expect(svg?.querySelectorAll('[data-row="forecast"][data-slot]')).toHaveLength(4);
      expect(svg?.querySelectorAll('[data-row="forecast"][data-slot="2"]')).toHaveLength(2);
      // Slot 3 has no spotter, but a driver: it is not open.
      expect(svg?.querySelectorAll('[data-open]')).toHaveLength(0);
      // The incident lies on the forecast row only, hatched red as the mockup draws it.
      const incident = svg?.querySelector('[data-incident]');
      expect(svg?.querySelectorAll('[data-incident]')).toHaveLength(1);
      expect(incident?.getAttribute('data-row')).toBe('forecast');
      expect(incident?.querySelector('rect[fill^="url(#incident-hatch-"]')).not.toBe(null);
      expect(text('Plan vs forecast')).toContain('Off track, tow and repair');
      expect(svg?.querySelector('[data-now]')).not.toBe(null);
      // A tick every 2 h from the start, at its time of day.
      expect(
        [...(svg?.querySelectorAll('[data-tick] text') ?? [])].map((t) => t.textContent),
      ).toEqual([0, 120, 240, 360].map((m) => clock(at(m))));
      // A driven slot is striped at full colour, never faded: its label keeps its contrast.
      const done = svg?.querySelector('[data-row="forecast"][data-done]');
      expect(done).not.toBe(null);
      expect(done?.getAttribute('opacity')).toBe(null);
      expect(done?.querySelector('rect[fill^="url(#done-hatch-"]')).not.toBe(null);
    });

    it('labels the cursor with the time, and puts the time ticks under the rows', async () => {
      await mount();
      const svg = section('Plan vs forecast')?.querySelector('svg');
      const label = svg?.querySelector('[data-now-label]');
      expect(label?.textContent).toBe(`Now ${clock(new Date(NOW).toISOString())}`);
      expect(svg?.getAttribute('aria-label')).toContain(
        `now ${clock(new Date(NOW).toISOString())}`,
      );
      const cursor = Number(svg?.querySelector('[data-now]')?.getAttribute('x1'));
      // The flag hangs from the pole and trails behind it: its edge on the line, its body to the left.
      const xs = (label?.querySelector('polygon')?.getAttribute('points') ?? '')
        .split(' ')
        .map((p) => Number(p.split(',')[0]));
      expect(Math.max(...xs)).toBeCloseTo(cursor, 0);
      expect(Math.min(...xs)).toBeLessThan(cursor - 40);
      // Every tick's time sits below the forecast row.
      const forecast = svg?.querySelector('[data-row="forecast"][data-slot] rect');
      const rowBottom =
        Number(forecast?.getAttribute('y')) + Number(forecast?.getAttribute('height'));
      const tickYs = [...(svg?.querySelectorAll('[data-tick] text') ?? [])].map((t) =>
        Number(t.getAttribute('y')),
      );
      expect(tickYs.length).toBeGreaterThan(0);
      expect(tickYs.every((y) => y > rowBottom)).toBe(true);
    });

    it('draws a running incident to scale, with the cursor in it', async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({
        ...ACTUALS,
        incidents: [
          {
            startedAt: new Date(NOW - 30_000).toISOString(),
            endedAt: null,
            costS: 30,
            trigger: 'contact',
            stint: null,
            tow: { durationS: 20, confirmed: true },
            repair: null,
            expectedBackAt: new Date(NOW + 30_000).toISOString(),
          },
        ],
      });
      await mount();
      const svg = section('Plan vs forecast')?.querySelector('svg');
      const mark = svg?.querySelector('[data-incident] rect');
      const x = Number(mark?.getAttribute('x'));
      const w = Number(mark?.getAttribute('width'));
      const cursor = Number(svg?.querySelector('[data-now]')?.getAttribute('x1'));
      // 60 s of a 6 h race across 916 units: no minimum width.
      expect(w).toBeCloseTo((60 / 21_600) * 916, 1);
      expect(cursor).toBeGreaterThan(x);
      expect(cursor).toBeLessThan(x + w);
    });

    it('says when there is no forecast to draw', async () => {
      api.getScheduleForecast = vi.fn().mockRejectedValue(new Error('down'));
      await mount();
      expect(text('Plan vs forecast')).toContain('No forecast yet.');
    });

    it('lists the slots driven, then ahead, then dropped, each linking to the schedule page', async () => {
      withForecast({
        slots: [
          ...RACE.slots,
          {
            slotNo: 4,
            state: 'dropped',
            driverId: 2,
            spotterId: null,
            plannedStart: at(360),
            start: at(360),
            end: at(360),
            diffMin: 0,
          },
        ],
      });
      await mount();
      const rows = [...(section('Slots')?.querySelectorAll('ol > li') ?? [])];
      expect(rows.map((r) => r.getAttribute('data-state'))).toEqual([
        'done',
        'running',
        'ahead',
        'dropped',
      ]);
      expect(rows[0]?.textContent).toContain(`${clock(at(0))} – ${clock(at(120))}`);
      expect(rows[1]?.textContent).toContain('17 laps');
      expect(rows[1]?.textContent).toContain('In the car');
      expect(rows[2]?.textContent).toContain(`planned ${clock(at(240))} (+6 min)`);
      expect(rows[3]?.className).toContain('line-through');
      expect(rows[2]?.querySelector('a')?.getAttribute('href')).toBe('/schedule/4#slot-3');
    });

    it("writes each slot's warnings under it", async () => {
      api.getSchedule = vi.fn().mockResolvedValue({
        ...LIVE,
        members: LIVE.members.map((m) =>
          m.userId === 1 ? { ...m, availability: { [at(240)]: 'hard' as const } } : m,
        ),
      });
      await mount();
      const row = section('Slots')?.querySelector('li[aria-label="Slot 3"]');
      expect(row?.textContent).toContain('Tom is on slot 3 but marked those hours as can’t.');
      expect(
        section('Plan vs forecast')?.querySelectorAll('[data-slot="3"][data-conflict]'),
      ).toHaveLength(2);
    });
  });
  describe('the incident card', () => {
    it("takes Now and Next's place above the bars while it shows", async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [contact] });
      await mount();
      expect(section('Now')).toBe(null);
      expect(section('Next')).toBe(null);
      expect(order()).toEqual(['Incident', 'Plan vs forecast', 'Slots']);
      expect(section('Ways to adjust')).toBe(null);
    });

    it('shows an incident while it runs, below the threshold too', async () => {
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [contact] });
      withForecast({ plan: { ...RACE.plan, running: { costS: 300, ofThreshold: 0.5 } } });
      await mount();
      const card = section('Incident');
      expect(card?.querySelector('h2')?.textContent).toBe('Incident · Ben · stint 2, 20 min in');
      expect(card?.getAttribute('data-flag')).toBe('red');
      // Its red is the mockup's, not the theme's danger shade (`.ht-plate[data-tone='incident']` in index.css).
      expect(card?.getAttribute('data-tone')).toBe('incident');
      expect(text('Incident')).toContain('Cost so far 5 min of a 10 min threshold');
      // The cost reads as text; the mockup has no bar.
      expect(card?.querySelector('[role="meter"]')).toBe(null);
    });

    it('lights the phase under way, and none once the incident has ended', async () => {
      const towed = { ...contact, tow: { durationS: 120, confirmed: true } };
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [towed] });
      await mount();
      const tiles = [...(section('Incident')?.querySelectorAll('li') ?? [])];
      expect(tiles.map((t) => t.textContent?.slice(0, 20))).toEqual([
        expect.stringContaining('Incident detected'),
        expect.stringContaining('Tow'),
        expect.stringContaining('Back on track'),
      ]);
      expect(tiles.map((t) => t.getAttribute('aria-current'))).toEqual([null, 'step', null]);

      act(() => render(null, host));
      const ended = { ...towed, endedAt: at(146), costS: 900 };
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [ended] });
      withForecast({ plan: { ...RACE.plan, state: 'off', since: at(149) } });
      await mount();
      expect(section('Incident')?.querySelector('[aria-current]')).toBe(null);
    });

    it('keeps an ended one while the schedule is off plan, and none once back on plan', async () => {
      const ended = { ...contact, endedAt: at(146), costS: 900 };
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [ended] });
      withForecast({ plan: { ...RACE.plan, state: 'off', since: at(149) } });
      await mount();
      expect(text('Incident')).toContain(`Off plan since ${clock(at(149))}`);
      act(() => render(null, host));
      withForecast({});
      await mount();
      expect(section('Incident')).toBe(null);
      expect(section('Now')).not.toBe(null);
    });
  });
  describe('ways to adjust', () => {
    const OFF = { plan: { ...RACE.plan, state: 'off' as const, since: at(140), driftMin: 32 } };
    // Keep Ben in: slot 2 runs to 16:30 and slot 3 is cut to the end. Change in the garage: Tom takes slot 2 at once.
    const keep: Suggestion = {
      kind: 'keep',
      title: 'Keep Ben in the car',
      isDefault: true,
      slots: [
        { n: 1, startMin: 0, endMin: 120 },
        { n: 2, startMin: 120, endMin: 270 },
        { n: 3, startMin: 270, endMin: 360 },
      ],
      positions: LIVE.positions,
      changed: [],
      effects: {
        starts: [{ slotNo: 3, start: at(270), diffMin: 30 }],
        added: [],
        shortened: [3],
        dropped: [],
        noDriver: [],
        warnings: [],
        laps: {
          team: 200,
          drivers: [
            { userId: 1, before: 132, after: 110 },
            { userId: 2, before: 68, after: 90 },
          ],
        },
        fairShare: 100,
      },
    };
    const change: Suggestion = {
      ...keep,
      kind: 'change_now',
      title: 'Use the repair for the driver change',
      isDefault: false,
      slots: [
        { n: 1, startMin: 0, endMin: 120 },
        { n: 2, startMin: 120, endMin: 155 },
        { n: 3, startMin: 155, endMin: 275 },
        { n: 4, startMin: 275, endMin: 360 },
      ],
      effects: { ...keep.effects, added: [4], shortened: [2], noDriver: [4] },
    };
    const card = (title: string) => host.querySelector(`article[aria-label="${title}"]`);
    const press = async (title: string, label: string) => {
      await act(async () => {
        [...(card(title)?.querySelectorAll('button') ?? [])]
          .find((b) => b.textContent === label)!
          .click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    };

    it('sits between the bars and the slots, under the incident', async () => {
      const ended = { ...contact, endedAt: at(146), costS: 900 };
      api.getScheduleActuals = vi.fn().mockResolvedValue({ ...ACTUALS, incidents: [ended] });
      withForecast(OFF);
      ways = [keep];
      await mount();
      expect(order()).toEqual(['Incident', 'Plan vs forecast', 'Ways to adjust', 'Slots']);
      expect(section('Now')).toBe(null);
    });

    describe('as a radio group', () => {
      const radio = (title: string) =>
        card(title)?.querySelector('button[role="radio"]') as HTMLButtonElement;
      const checked = () =>
        [...host.querySelectorAll('[role="radiogroup"] [role="radio"]')].map((r) =>
          r.getAttribute('aria-checked'),
        );

      it('always has one way selected, the default at first, and marks its card', async () => {
        withForecast(OFF);
        ways = [keep, change];
        await mount();
        expect(host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(
          'Way to adjust',
        );
        expect(checked()).toEqual(['true', 'false']);
        expect(card('Keep Ben in the car')?.getAttribute('data-selected')).toBe('');
        expect(card('Use the repair for the driver change')?.getAttribute('data-selected')).toBe(
          null,
        );
        // Nothing is laid over the page for the default.
        expect(section('Plan vs forecast')?.textContent).not.toContain('Previewing');
      });

      it('moves the selection to the way chosen, and keeps it when it is chosen again', async () => {
        withForecast(OFF);
        ways = [keep, change];
        await mount();
        await press('Use the repair for the driver change', 'Preview');
        expect(checked()).toEqual(['false', 'true']);
        expect(card('Use the repair for the driver change')?.getAttribute('data-selected')).toBe(
          '',
        );
        await press('Use the repair for the driver change', 'Preview');
        expect(checked()).toEqual(['false', 'true']);
        await press('Keep Ben in the car', 'Preview');
        expect(checked()).toEqual(['true', 'false']);
      });

      it('moves with the arrow keys, wrapping round, only the selected way in the tab order', async () => {
        withForecast(OFF);
        ways = [keep, change];
        await mount();
        const key = async (title: string, name: string) => {
          await act(async () => {
            radio(title).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
          });
        };
        expect([
          radio('Keep Ben in the car').tabIndex,
          radio('Use the repair for the driver change').tabIndex,
        ]).toEqual([0, -1]);
        await key('Keep Ben in the car', 'ArrowRight');
        expect(checked()).toEqual(['false', 'true']);
        expect(document.activeElement).toBe(radio('Use the repair for the driver change'));
        await key('Use the repair for the driver change', 'ArrowDown');
        expect(checked()).toEqual(['true', 'false']);
        await key('Keep Ben in the car', 'ArrowLeft');
        expect(checked()).toEqual(['false', 'true']);
      });
    });

    it('offers none on plan', async () => {
      ways = [keep];
      await mount();
      expect(section('Ways to adjust')).toBe(null);
    });

    it('offers each way while off plan, the default first, saying what it does', async () => {
      withForecast(OFF);
      ways = [keep, change];
      await mount();
      const titles = [...(section('Ways to adjust')?.querySelectorAll('article h3') ?? [])].map(
        (h) => h.textContent,
      );
      expect(titles).toEqual(['Keep Ben in the car', 'Use the repair for the driver change']);
      expect(card('Keep Ben in the car')?.textContent).toContain('Default · if nobody decides');
      expect(card('Keep Ben in the car')?.textContent).toContain(
        `Slot 3 starts ${clock(at(270))}, +30 min`,
      );
      expect(card('Use the repair for the driver change')?.textContent).toContain(
        'AlternativeNext',
      );
      expect(card('Use the repair for the driver change')?.textContent).toContain('AddedSlot 4');
    });

    it("previews a way on the bars' forecast row, the slots and the laps, and goes back on choosing the default", async () => {
      withForecast(OFF);
      ways = [keep, change];
      await mount();
      await press('Use the repair for the driver change', 'Preview');
      const bars = section('Plan vs forecast');
      expect(bars?.textContent).toContain('Previewing: Use the repair for the driver change');
      // The forecast row is the way's, labelled Preview; the plan row stays the real plan.
      expect(bars?.querySelector('svg')?.textContent).toContain('Preview');
      expect(bars?.querySelectorAll('[data-row="plan"][data-slot]')).toHaveLength(3);
      expect(bars?.querySelectorAll('[data-row="forecast"][data-slot]')).toHaveLength(4);
      const slots = section('Slots · previewing Use the repair for the driver change');
      expect(slots?.querySelectorAll('ol > li')).toHaveLength(4);
      expect(text('Team totals')).toContain('132 → 110 / 100');
      // Choosing the default goes back to the forecast the page already showed.
      await press('Keep Ben in the car', 'Preview');
      expect(
        section('Plan vs forecast')?.querySelectorAll('[data-row="plan"][data-slot]'),
      ).toHaveLength(3);
      expect(section('Plan vs forecast')?.querySelector('svg')?.textContent).not.toContain(
        'Preview',
      );
      expect(text('Team totals')).not.toContain('→');
    });

    it('applies a way, says so, and undoes it from the notice', async () => {
      withForecast(OFF);
      ways = [keep];
      api.replanSchedule = vi.fn().mockResolvedValue({ ...LIVE, lastGroupId: '41' });
      api.undoScheduleChange = vi.fn().mockResolvedValue(LIVE);
      await mount();
      await press('Keep Ben in the car', 'Apply');
      expect(api.replanSchedule).toHaveBeenCalledWith(
        4,
        expect.objectContaining({ suggestion: 'keep', slots: keep.slots, positions: [] }),
      );
      const notice = host.querySelector('[role="status"]');
      expect(notice?.textContent).toContain(
        'Applied: Keep Ben in the car. The plan now follows it.',
      );
      await act(async () => {
        [...notice!.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '41');
      expect(host.querySelector('[role="status"]')).toBe(null);
    });

    it('says why an apply was refused', async () => {
      withForecast(OFF);
      ways = [keep];
      api.replanSchedule = vi
        .fn()
        .mockRejectedValue(
          new ApiError(409, 'Conflict', 'conflict', 'The plan changed since this was worked out.'),
        );
      await mount();
      await press('Keep Ben in the car', 'Apply');
      expect(card('Keep Ben in the car')?.querySelector('[role="alert"]')?.textContent).toBe(
        'The plan changed since this was worked out.',
      );
    });

    it('closes and hides Edit while a way is previewed: the rows are the suggestion', async () => {
      withForecast(OFF);
      ways = [keep, change];
      await mount();
      const editOf = (n: number) =>
        [...(section('Slots')?.querySelectorAll(`li[aria-label="Slot ${n}"] button`) ?? [])].find(
          (b) => b.textContent === 'Edit',
        ) as HTMLButtonElement | undefined;
      await act(async () => editOf(3)!.click());
      expect(host.querySelector('[aria-label="Plan, slot 3"]')).not.toBe(null);
      await press('Use the repair for the driver change', 'Preview');
      expect(host.querySelector('[aria-label="Plan, slot 3"]')).toBe(null);
      expect(host.querySelectorAll('li[aria-label^="Slot"] button')).toHaveLength(0);
    });

    it('offers no Apply once the race is completed', async () => {
      withForecast(OFF);
      ways = [keep];
      api.getSchedule = vi.fn().mockResolvedValue({ ...LIVE, status: 'completed' });
      await mount();
      const labels = [...(card('Keep Ben in the car')?.querySelectorAll('button') ?? [])].map(
        (b) => b.textContent,
      );
      expect(labels).toEqual(['Preview']);
    });
  });
});
