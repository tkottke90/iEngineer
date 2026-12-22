import {
  NO_ACTUALS,
  type ActualIncident,
  type ForecastSlot,
  type PlanWarning,
  type SchedulePlanState,
  type SchedulePosition,
  type Suggestion,
} from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { clock } from '@/routes/schedule/schedule.utils';
import { detail, forecast as forecastOf } from '@/testing/schedules';
import {
  barsOf,
  countdownText,
  diffText,
  driftText,
  hmsText,
  incidentView,
  nameOf,
  plannedEndOf,
  previewRowsOf,
  shownIncident,
  suggestionRows,
} from './schedule-view.utils';

const T0 = Date.parse('2027-01-23T12:00:00.000Z');

describe('schedule view helpers', () => {
  it('says how far the forecast runs from the plan, and nothing within a minute', () => {
    expect(driftText(6)).toBe('Behind plan +6 min');
    expect(driftText(-2)).toBe('Ahead of plan −2 min');
    expect(driftText(1)).toBe(null);
    expect(driftText(-1)).toBe(null);
    expect(driftText(null)).toBe(null);
  });

  it('writes a difference from the plan', () => {
    expect([diffText(4), diffText(-3), diffText(0)]).toEqual(['+4 min', '−3 min', 'on time']);
  });

  it('writes a span as hours, minutes and seconds, never below zero', () => {
    expect(hmsText(19 * 3_600_000 + 55 * 60_000)).toBe('19:55:00');
    expect(hmsText(65_500)).toBe('0:01:05');
    expect(hmsText(-5000)).toBe('0:00:00');
  });

  it('counts down to a time in minutes, then hours', () => {
    const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
    expect(countdownText(at(42), T0)).toBe('in 42 min');
    expect(countdownText(at(65), T0)).toBe('in 1 h 05 min');
    expect(countdownText(at(0.4), T0)).toBe('now');
    expect(countdownText(at(-10), T0)).toBe('now');
  });

  it('names a member, someone not on the roster, or nobody', () => {
    const d = detail();
    expect([nameOf(d, 2), nameOf(d, 99), nameOf(d, null)]).toEqual(['Ben', 'Someone', null]);
  });

  it("finds a slot's planned end from the start time and the plan's own slots", () => {
    const d = detail({ startsAt: '2027-01-23T12:00:00.000Z' });
    expect(plannedEndOf(d, 2)).toBe('2027-01-23T16:00:00.000Z');
    const retimed = { ...d, slotPlan: [{ n: 1, startMin: 0, endMin: 150 }] };
    expect(plannedEndOf(retimed, 1)).toBe('2027-01-23T14:30:00.000Z');
    expect(plannedEndOf(detail(), 1)).toBe(null);
  });
});

describe('barsOf', () => {
  const at = (min: number) => T0 + min * 60_000;
  const iso = (min: number) => new Date(at(min)).toISOString();
  // Three 2 h slots from 12:00Z; the race runs to 18:20, 6 min late in slot 2, so a short slot is added at the end.
  const d = detail({ startsAt: iso(0) });
  const positions: SchedulePosition[] = [
    { slotNo: 1, role: 'driver', userId: 1 },
    { slotNo: 2, role: 'driver', userId: 2 },
    { slotNo: 3, role: 'spotter', userId: 2 },
  ];
  const slot = (
    slotNo: number,
    state: ForecastSlot['state'],
    from: number,
    to: number,
    driverId: number | null,
  ): ForecastSlot => ({
    slotNo,
    state,
    driverId,
    spotterId: null,
    plannedStart: state === 'added' ? null : iso((slotNo - 1) * 120),
    start: iso(from),
    end: iso(to),
    diffMin: null,
  });
  const forecast = {
    raceStart: iso(0),
    raceEnd: { at: iso(380), source: 'session' as const },
    slots: [
      slot(1, 'done', 0, 120, 1),
      slot(2, 'running', 120, 246, 2),
      slot(3, 'ahead', 246, 366, null),
      slot(4, 'added', 366, 380, null),
    ],
  };
  const bars = (over: Partial<Parameters<typeof barsOf>[0]> = {}) =>
    barsOf({ d, positions, forecast, incidents: [], warnings: [], nowMs: at(150), ...over });
  const spans = (blocks: { slotNo: number; from: number; to: number }[]) =>
    blocks.map((b) => [b.slotNo, (b.from - T0) / 60_000, (b.to - T0) / 60_000]);

  it('puts the plan and the forecast on one axis, from the race start to the later end, with hour ticks', () => {
    const b = bars();
    expect([b.startMs, b.endMs]).toEqual([at(0), at(380)]);
    expect(b.hours).toEqual([60, 120, 180, 240, 300, 360].map(at));
    expect(spans(b.plan)).toEqual([
      [1, 0, 120],
      [2, 120, 240],
      [3, 240, 360],
    ]);
    expect(spans(b.forecast)).toEqual([
      [1, 0, 120],
      [2, 120, 246],
      [3, 246, 366],
      [4, 366, 380],
    ]);
    expect(b.forecast.map((x) => x.state)).toEqual(['done', 'running', 'ahead', 'added']);
  });

  it('marks the slots nobody drives, and leaves out the ones the race end dropped', () => {
    const dropped = {
      ...forecast,
      slots: [...forecast.slots.slice(0, 3), slot(4, 'dropped', 366, 366, 1)],
    };
    const b = bars({ forecast: dropped });
    expect(b.plan.map((x) => x.open)).toEqual([false, false, true]);
    expect(b.forecast.map((x) => x.slotNo)).toEqual([1, 2, 3]);
  });

  it('marks a slot whose holder marked its hours as can’t, and nothing for the other rules', () => {
    const warnings: PlanWarning[] = [
      { rule: 'availability', userId: 2, slots: [2, 3] },
      { rule: 'availability', userId: 1, slots: [3] },
      { rule: 'maxStintsInRow', userId: 1, slots: [1] },
    ];
    const b = bars({ warnings });
    // Ben drives 2 and spots 3; Tom holds nothing in 3.
    expect(b.plan.map((x) => x.conflict)).toEqual([false, true, true]);
    expect(b.forecast.map((x) => x.conflict)).toEqual([false, true, true, false]);
  });

  it('spans each incident, to now while it runs, clipped to the axis', () => {
    const b = bars({
      incidents: [
        { startedAt: iso(-10), endedAt: iso(5) },
        { startedAt: iso(30), endedAt: iso(40) },
        { startedAt: iso(140), endedAt: null },
      ],
    });
    expect(spans(b.incidents.map((i) => ({ slotNo: 0, ...i })))).toEqual([
      [0, 0, 5],
      [0, 30, 40],
      [0, 140, 150],
    ]);
  });

  it("draws a re-timed plan's own slots, and counts from the race start without a start time", () => {
    const retimed = {
      ...d,
      slotPlan: [
        { n: 1, startMin: 0, endMin: 150 },
        { n: 2, startMin: 150, endMin: 360 },
      ],
    };
    expect(spans(bars({ d: retimed }).plan)).toEqual([
      [1, 0, 150],
      [2, 150, 360],
    ]);
    const unset = bars({ d: detail(), forecast: { ...forecast, raceStart: iso(10) } });
    expect(spans(unset.plan)[0]).toEqual([1, 10, 130]);
  });
});

describe('the incident card', () => {
  const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
  const incident = (over: Partial<ActualIncident> = {}): ActualIncident => ({
    startedAt: iso(70),
    endedAt: null,
    costS: 660,
    trigger: 'contact',
    stint: { no: 2, minutesIn: 5.2, lap: 3 },
    tow: null,
    repair: null,
    expectedBackAt: null,
    ...over,
  });
  const plan = (over: Partial<SchedulePlanState> = {}): SchedulePlanState => ({
    ...forecastOf().plan,
    ...over,
  });
  const actuals = (incidents: ActualIncident[]) => ({
    ...NO_ACTUALS,
    incidents,
    periods: [
      {
        slotNo: 2,
        driver: { userId: 2, name: 'Ben' },
        startedAt: iso(60),
        endedAt: null,
        laps: 3,
        stintNos: [2],
        running: true,
        affectedByGap: false,
        spotter: { driver: null, manual: null },
        manual: {},
        stints: [],
      },
    ],
  });

  it('shows the incident still running, else the latest while off plan, else none', () => {
    const ended = incident({ startedAt: iso(10), endedAt: iso(20) });
    const later = incident({ startedAt: iso(30), endedAt: iso(35) });
    const running = incident();
    const on = { plan: plan() };
    const off = { plan: plan({ state: 'off' }) };
    expect(shownIncident(actuals([ended, running]), on)).toBe(running);
    expect(shownIncident(actuals([later, ended]), off)).toBe(later);
    expect(shownIncident(actuals([later, ended]), on)).toBe(null);
    expect(shownIncident(null, off)).toBe(null);
  });

  it('says what was seen, its stint and driver, and that it is not known when the car is back', () => {
    const v = incidentView(
      incident(),
      actuals([]),
      plan({ running: { costS: 660, ofThreshold: 1.1 } }),
    );
    // The panel is titled Incident already.
    expect(v.title).toBe('Ben · stint 2, 5 min in');
    expect(incidentView(incident({ stint: null }), actuals([]), plan()).title).toBe(null);
    expect(v.rows).toEqual([
      {
        label: 'Detected',
        value: `${clock(iso(70))} · Incident count rose, then slow or off the track`,
      },
      { label: 'Back on track', value: 'not known yet' },
    ]);
    expect(v.cost).toBe('11 min of a 10 min threshold');
    expect(v.ratio).toBe(1.1);
  });

  it("gives the tow, the repair with the game's time left, and when the car is expected back", () => {
    const v = incidentView(
      incident({
        trigger: 'tow',
        tow: { durationS: 120, confirmed: true },
        repair: { stopEnteredAt: iso(72), durationS: 540, leftS: 1260 },
        expectedBackAt: iso(92),
      }),
      actuals([]),
      plan({ running: { costS: 660, ofThreshold: 1.1 } }),
    );
    expect(v.rows.slice(1)).toEqual([
      { label: 'Tow', value: '2:00 · confirmed from game data' },
      { label: 'Repair', value: "9:00 · 21:00 left, from the game's repair time" },
      { label: 'Back on track', value: `~${clock(iso(92))}` },
    ]);
    const probable = incidentView(
      incident({ tow: { durationS: 90, confirmed: false } }),
      actuals([]),
      plan(),
    );
    expect(probable.rows[1]).toEqual({ label: 'Tow', value: '1:30 · probable' });
  });

  it('gives an ended one its cost against the threshold, the laps lost and the slack used, and since when off plan', () => {
    const v = incidentView(
      incident({ endedAt: iso(102), costS: 1920 }),
      actuals([]),
      plan({
        state: 'off',
        since: iso(80),
        incidents: [{ startedAt: iso(70), costS: 1920, slackUsedMin: 10, lapsLost: 11 }],
      }),
    );
    expect(v.rows.at(-1)).toEqual({ label: 'Back on track', value: clock(iso(102)) });
    expect(v.cost).toBe('32 min of a 10 min threshold');
    expect(v.ratio).toBeCloseTo(3.2);
    expect(v.offSince).toBe(`Off plan since ${clock(iso(80))}`);
    expect(v.lapsLost).toBe('~11 laps of running lost');
    expect(v.slack).toBe('10 min of end-of-race slack used up first');
  });
});

describe('a way to adjust', () => {
  const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
  // Three 2 h slots from 12:00Z; slot 1 driven. The way: slot 2 runs to 14:30, slot 3 follows, and the time left at
  // the end becomes slot 4 with nobody in it. Eric takes slot 3 from Tom.
  const d = detail({
    startsAt: iso(0),
    lockedThrough: 1,
    members: [...detail().members, { ...detail().members[1]!, userId: 3, name: 'Eric' }],
    positions: [
      { slotNo: 1, role: 'driver', userId: 1 },
      { slotNo: 2, role: 'driver', userId: 2 },
      { slotNo: 3, role: 'driver', userId: 1 },
    ],
  });
  const way: Suggestion = {
    kind: 'resolve',
    title: 'Change driver and fix the knock-on',
    isDefault: false,
    slots: [
      { n: 1, startMin: 0, endMin: 120 },
      { n: 2, startMin: 120, endMin: 150 },
      { n: 3, startMin: 150, endMin: 270 },
      { n: 4, startMin: 270, endMin: 360 },
    ],
    positions: [
      { slotNo: 1, role: 'driver', userId: 1 },
      { slotNo: 2, role: 'driver', userId: 2 },
      { slotNo: 3, role: 'driver', userId: 3 },
    ],
    changed: [{ slotNo: 3, role: 'driver', from: 1, to: 3 }],
    effects: {
      starts: [
        { slotNo: 2, start: iso(120), diffMin: 0 },
        { slotNo: 3, start: iso(150), diffMin: -90 },
        { slotNo: 4, start: iso(270), diffMin: null },
      ],
      added: [4],
      shortened: [2],
      dropped: [],
      noDriver: [4],
      warnings: [],
      laps: { team: 200, drivers: [] },
      fairShare: 67,
    },
  };

  it('says what it does: the next start, the slots it changes, the warnings, the positions and the laps', () => {
    expect(suggestionRows(way, d)).toEqual([
      { label: 'Next', value: `Slot 2 starts ${clock(iso(120))}, on time` },
      { label: 'Added', value: 'Slot 4' },
      { label: 'Shortened', value: 'Slot 2' },
      { label: 'No driver', value: 'Slot 4' },
      { label: 'Warnings', value: 'None' },
      { label: 'Slot 3 driver', value: 'Tom → Eric' },
      { label: 'Team laps', value: '~200 · fair share 67 (unchanged)' },
    ]);
  });

  it('gives its slots as rows with their moves, keeping what was driven, then what it drops', () => {
    const f = {
      raceStart: iso(0),
      slots: [
        {
          slotNo: 1,
          state: 'done' as const,
          driverId: 1,
          spotterId: null,
          plannedStart: iso(0),
          start: iso(0),
          end: iso(120),
          diffMin: 0,
        },
      ],
    };
    const rows = previewRowsOf(way, d, f);
    expect(rows.map((r) => [r.slotNo, r.state, r.driverId, r.diffMin])).toEqual([
      [1, 'done', 1, 0],
      [2, 'ahead', 2, 0],
      [3, 'ahead', 3, -90],
      [4, 'added', null, null],
    ]);
    expect([rows[2]!.start, rows[2]!.end, rows[2]!.plannedStart]).toEqual([
      iso(150),
      iso(270),
      iso(240),
    ]);
    const dropping = previewRowsOf(
      {
        ...way,
        slots: way.slots.slice(0, 2),
        effects: { ...way.effects, added: [], dropped: [3] },
      },
      d,
      f,
    );
    expect(dropping.at(-1)).toMatchObject({
      slotNo: 3,
      state: 'dropped',
      driverId: 1,
      start: iso(240),
    });
  });
});
