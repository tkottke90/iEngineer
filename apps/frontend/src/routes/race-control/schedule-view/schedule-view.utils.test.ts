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
  driverChangeOf,
  driftText,
  hmsText,
  incidentView,
  nameOf,
  ordinal,
  plannedEndOf,
  previewRowsOf,
  shownIncident,
  suggestionRows,
  type Block as SlotBar,
  type RepairBar,
} from './schedule-view.utils';

const T0 = Date.parse('2027-01-23T12:00:00.000Z');

type IncidentIn = Parameters<typeof barsOf>[0]['incidents'][number];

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
  /** The forecast row's slot pieces and its repair blocks, each as a plain list. */
  const slotsIn = (b: ReturnType<typeof bars>) =>
    b.forecast.filter((x): x is SlotBar => x.kind === 'slot');
  const repairsIn = (b: ReturnType<typeof bars>) =>
    b.forecast.filter((x): x is RepairBar => x.kind === 'repair');
  const minutes = (ms: number) => (ms - T0) / 60_000;
  const tow = { durationS: 120, confirmed: true };
  const repair = { stopEnteredAt: iso(32), durationS: 480, leftS: 0 };
  const incident = (
    from: number,
    to: number | null,
    over: Partial<IncidentIn> = {},
  ): IncidentIn => ({
    startedAt: iso(from),
    endedAt: to === null ? null : iso(to),
    expectedBackAt: null,
    tow: null,
    repair: null,
    ...over,
  });

  it('puts the plan and the forecast on one axis, from the race start to the later end, with a tick every 2 h', () => {
    const b = bars();
    expect([b.startMs, b.endMs]).toEqual([at(0), at(380)]);
    expect(b.ticks).toEqual([0, 120, 240, 360].map(at));
    expect(spans(b.plan)).toEqual([
      [1, 0, 120],
      [2, 120, 240],
      [3, 240, 360],
    ]);
    expect(spans(slotsIn(b))).toEqual([
      [1, 0, 120],
      [2, 120, 246],
      [3, 246, 366],
      [4, 366, 380],
    ]);
    expect(slotsIn(b).map((x) => x.state)).toEqual(['done', 'running', 'ahead', 'added']);
  });

  it('marks the slots nobody drives, and leaves out the ones the race end dropped', () => {
    const dropped = {
      ...forecast,
      slots: [...forecast.slots.slice(0, 3), slot(4, 'dropped', 366, 366, 1)],
    };
    const b = bars({ forecast: dropped });
    expect(b.plan.map((x) => x.open)).toEqual([false, false, true]);
    expect(slotsIn(b).map((x) => x.slotNo)).toEqual([1, 2, 3]);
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
    expect(slotsIn(b).map((x) => x.conflict)).toEqual([false, true, true, false]);
  });

  it('spans each incident to its end, or while it runs to when the car is expected back, clipped to the axis', () => {
    const b = bars({
      incidents: [
        incident(-10, 5),
        incident(30, 40, { tow, repair }),
        incident(140, null, { expectedBackAt: iso(170), tow }),
      ],
    });
    expect(repairsIn(b).map((i) => [minutes(i.from), minutes(i.to), i.what, i.until])).toEqual([
      [0, 5, 'Incident', 'ended'],
      [30, 40, 'Tow and repair', 'ended'],
      [140, 170, 'Tow', 'expected'],
    ]);
    // Running with no expected return, or one already past: to now.
    const late = bars({ incidents: [incident(140, null, { expectedBackAt: iso(145), repair })] });
    expect(repairsIn(late).map((i) => [minutes(i.to), i.what, i.until])).toEqual([
      [150, 'Repair', 'now'],
    ]);
  });

  describe('the incident as a block in the forecast row (Docs/Specs/schedule-incident-panel.md §8)', () => {
    /** Each block on the row as [kind, slot, from, to] in minutes. */
    const row = (b: ReturnType<typeof bars>) =>
      b.forecast.map((x) => [
        x.kind,
        x.kind === 'slot' ? x.slotNo : 0,
        minutes(x.from),
        minutes(x.to),
      ]);

    it('cuts the slot holding an incident into the part before, the incident and the part after', () => {
      const b = bars({ incidents: [incident(140, 160, { tow, repair })] });
      expect(row(b)).toEqual([
        ['slot', 1, 0, 120],
        ['slot', 2, 120, 140],
        ['repair', 0, 140, 160],
        ['slot', 2, 160, 246],
        ['slot', 3, 246, 366],
        ['slot', 4, 366, 380],
      ]);
      // The later slots are where the forecast put them: the cut moves nothing.
      expect(spans(slotsIn(b)).slice(-2)).toEqual([
        [3, 246, 366],
        [4, 366, 380],
      ]);
    });

    it('flags only the edges an incident cut, so a real slot edge stays a pit stop', () => {
      const b = bars({ incidents: [incident(140, 160, { repair })] });
      const [before, after] = slotsIn(b).filter((x) => x.slotNo === 2);
      expect(
        [before!.cutStart, before!.cutEnd, after!.cutStart, after!.cutEnd].map(Boolean),
      ).toEqual([false, true, true, false]);
    });

    it("cuts both slots an incident crosses, and a slot's remainder after two incidents", () => {
      const across = bars({ incidents: [incident(110, 130, { tow, repair })] });
      expect(row(across).slice(0, 4)).toEqual([
        ['slot', 1, 0, 110],
        ['repair', 0, 110, 130],
        ['slot', 2, 130, 246],
        ['slot', 3, 246, 366],
      ]);
      const twice = bars({ incidents: [incident(130, 140, { repair }), incident(160, 170)] });
      expect(row(twice).slice(1, 6)).toEqual([
        ['slot', 2, 120, 130],
        ['repair', 0, 130, 140],
        ['slot', 2, 140, 160],
        ['repair', 0, 160, 170],
        ['slot', 2, 170, 246],
      ]);
    });

    it('keeps a slot whole when no incident touches it, and puts one in a pit gap between slots', () => {
      const gap = bars({
        forecast: {
          ...forecast,
          slots: [slot(1, 'done', 0, 100, 1), slot(2, 'running', 130, 246, 2)],
        },
        incidents: [incident(105, 125, { repair })],
      });
      expect(row(gap)).toEqual([
        ['slot', 1, 0, 100],
        ['repair', 0, 105, 125],
        ['slot', 2, 130, 246],
      ]);
    });

    it('draws a running incident with an expected return to that return, the slot after it unchanged', () => {
      const b = bars({ incidents: [incident(140, null, { expectedBackAt: iso(170), tow })] });
      expect(row(b).slice(1, 5)).toEqual([
        ['slot', 2, 120, 140],
        ['repair', 0, 140, 170],
        ['slot', 2, 170, 246],
        ['slot', 3, 246, 366],
      ]);
    });

    it('drops a piece of a cut slot under a minute: clock noise between two ways of reckoning the return, not a stint', () => {
      // The way ends slot 2 half a minute after the incident does.
      const b = bars({
        forecast: {
          ...forecast,
          slots: [slot(1, 'done', 0, 120, 1), slot(2, 'running', 120, 170.5, 2)],
        },
        incidents: [incident(140, 170, { repair })],
      });
      expect(row(b)).toEqual([
        ['slot', 1, 0, 120],
        ['slot', 2, 120, 140],
        ['repair', 0, 140, 170],
      ]);
      // A minute or more is a drive.
      const longer = bars({
        forecast: {
          ...forecast,
          slots: [slot(1, 'done', 0, 120, 1), slot(2, 'running', 120, 171, 2)],
        },
        incidents: [incident(140, 170, { repair })],
      });
      expect(row(longer).at(-1)).toEqual(['slot', 2, 170, 171]);
    });

    it("draws a previewed way's slots as the forecast row, the plan row staying the real plan", () => {
      // The way shortens the running slot 2 to the incident's end, and slot 3 starts straight after it.
      const way = [
        slot(1, 'done', 0, 120, 1),
        slot(2, 'running', 120, 170, 2),
        slot(3, 'ahead', 170, 290, 1),
        slot(4, 'added', 290, 380, null),
      ];
      const b = bars({
        incidents: [incident(140, null, { expectedBackAt: iso(170), tow, repair })],
        preview: { slots: way, positions, warnings: [] },
      });
      expect(spans(b.plan)).toEqual([
        [1, 0, 120],
        [2, 120, 240],
        [3, 240, 360],
      ]);
      // Slot 2 is only the part before the incident: its remainder is gone, and slot 3 begins where the incident ends.
      expect(row(b)).toEqual([
        ['slot', 1, 0, 120],
        ['slot', 2, 120, 140],
        ['repair', 0, 140, 170],
        ['slot', 3, 170, 290],
        ['slot', 4, 290, 380],
      ]);
    });

    it("marks the previewed way's availability conflicts on its row, the plan's own on the plan row", () => {
      const own: PlanWarning[] = [{ rule: 'availability', userId: 1, slots: [1] }];
      const way: PlanWarning[] = [{ rule: 'availability', userId: 2, slots: [2] }];
      const b = bars({
        warnings: own,
        preview: { slots: forecast.slots, positions, warnings: way },
      });
      expect(b.plan.map((x) => x.conflict)).toEqual([true, false, false]);
      expect(slotsIn(b).map((x) => x.conflict)).toEqual([false, true, false, false]);
    });

    it('leaves no two blocks overlapping, with an incident anywhere', () => {
      const b = bars({
        incidents: [incident(-10, 5), incident(30, 40, { repair }), incident(110, 130, { tow })],
      });
      const sorted = [...b.forecast].sort((x, y) => x.from - y.from);
      sorted.slice(1).forEach((x, i) => expect(x.from).toBeGreaterThanOrEqual(sorted[i]!.to));
    });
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
  const d = detail();
  /** The forecast's three 2 h slots from 12:00Z, driven by these user ids (null: nobody). */
  const slots = (...drivers: (number | null)[]): ForecastSlot[] =>
    forecastOf().slots.map((s, i) => ({ ...s, driverId: drivers[i] ?? null }));
  const view = (
    inc: ActualIncident,
    over: {
      plan?: Partial<SchedulePlanState>;
      slots?: ForecastSlot[];
      workingMs?: number | null;
    } = {},
  ) =>
    incidentView(
      inc,
      actuals([]),
      forecastOf({
        plan: plan(over.plan),
        slots: over.slots ?? slots(),
        lapTime: {
          workingMs: over.workingMs === undefined ? 105_300 : over.workingMs,
          source: 'planned',
          averageMs: null,
        },
      }),
      d,
    );
  const tile = (v: ReturnType<typeof view>, label: string) =>
    v.tiles.find((t) => t.label === label);
  const fact = (v: ReturnType<typeof view>, lead: RegExp) => v.facts.find((f) => lead.test(f.lead));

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

  it('names the driver and the stint, or nothing when neither is known', () => {
    expect(view(incident()).title).toBe('Ben · stint 2, 5 min in');
    expect(view(incident({ stint: null })).title).toBe(null);
  });

  it('shows only the phases that happened: a contact is detected, and its return is not known yet', () => {
    expect(view(incident()).tiles).toEqual([
      {
        label: 'Incident detected',
        value: clock(iso(70)),
        caption: 'Incident count rose, then slow or off the track. Lap 3 of the stint.',
        tone: 'muted',
        active: true,
      },
      {
        label: 'Back on track',
        value: '—',
        caption: 'Not known yet',
        tone: 'muted',
        active: false,
      },
    ]);
    const noLap = view(incident({ stint: { no: 2, minutesIn: 5, lap: null } }));
    expect(tile(noLap, 'Incident detected')?.caption).toBe(
      'Incident count rose, then slow or off the track.',
    );
  });

  it('shows no Repair tile for a tow with nothing to repair', () => {
    const v = view(
      incident({ trigger: 'tow', tow: { durationS: 150, confirmed: false }, repair: null }),
    );
    expect(v.tiles.map((t) => t.label)).toEqual(['Incident detected', 'Tow', 'Back on track']);
  });

  it("gives the tow, the repair with the game's time left, and when the car is expected back", () => {
    const v = view(
      incident({
        trigger: 'tow',
        tow: { durationS: 120, confirmed: true },
        repair: { stopEnteredAt: iso(72), durationS: 540, leftS: 1260 },
        expectedBackAt: iso(92),
      }),
    );
    expect(v.tiles.map((t) => t.label)).toEqual([
      'Incident detected',
      'Tow',
      'Repair',
      'Back on track',
    ]);
    expect(tile(v, 'Incident detected')?.caption).toBe('Towed. Lap 3 of the stint.');
    expect(tile(v, 'Tow')).toEqual({
      label: 'Tow',
      value: '2:00',
      caption: 'Confirmed from game data',
      tone: 'good',
      active: false,
    });
    expect(tile(v, 'Repair')).toEqual({
      label: 'Repair',
      value: '9:00',
      caption: "21:00 left, from the game's repair time",
      tone: 'muted',
      active: true,
    });
    expect(tile(v, 'Back on track')).toEqual({
      label: 'Back on track',
      value: `~${clock(iso(92))}`,
      caption: '22 min off track in total',
      tone: 'muted',
      active: false,
    });

    const probable = view(incident({ tow: { durationS: 90, confirmed: false } }));
    expect(tile(probable, 'Tow')).toMatchObject({
      caption: 'Probable',
      tone: 'muted',
      active: true,
    });
    const noneLeft = view(
      incident({ repair: { stopEnteredAt: iso(72), durationS: 540, leftS: 0 } }),
    );
    expect(tile(noneLeft, 'Repair')?.caption).toBe("From the game's repair time");
    // The driver is out of the car: the time is counted down from the game's last reading.
    const estimated = view(
      incident({
        repair: { stopEnteredAt: iso(72), durationS: 540, leftS: 300, estimated: true },
      }),
    );
    expect(tile(estimated, 'Repair')?.caption).toBe(
      "5:00 left, estimated from the game's last repair time",
    );
  });

  it('lights no phase once the incident has ended, and gives the time it came back', () => {
    const v = view(
      incident({ endedAt: iso(102), costS: 1920, tow: { durationS: 120, confirmed: true } }),
    );
    expect(v.tiles.every((t) => !t.active)).toBe(true);
    expect(tile(v, 'Back on track')).toMatchObject({
      value: clock(iso(102)),
      caption: '32 min off track in total',
    });
  });

  it('counts the laps of running lost, and leaves them out without a lap time or under one lap', () => {
    // 11 min over a 1:45.3 lap.
    expect(fact(view(incident()), /laps$/)).toEqual({
      lead: '~6 laps',
      rest: 'of running lost',
      tone: 'plain',
    });
    expect(fact(view(incident(), { workingMs: null }), /laps$/)).toBe(undefined);
    expect(fact(view(incident({ costS: 40 })), /laps?$/)).toBe(undefined);
    expect(fact(view(incident({ costS: 100 })), /laps?$/)?.lead).toBe('~1 lap');
  });

  it('weighs the cost so far against the threshold, and says since when the race is off plan', () => {
    const over = view(incident(), {
      plan: { state: 'off', since: iso(73), running: { costS: 660, ofThreshold: 1.1 } },
    });
    expect(fact(over, /^Cost/)).toEqual({
      lead: 'Cost so far 11 min',
      rest: `of a 10 min threshold. Off plan since ${clock(iso(73))}, when the forecast passed it.`,
      tone: 'alert',
    });
    const under = view(incident({ costS: 300 }), {
      plan: { running: { costS: 300, ofThreshold: 0.5 } },
    });
    expect(fact(under, /^Cost/)).toEqual({
      lead: 'Cost so far 5 min',
      rest: 'of a 10 min threshold',
      tone: 'warn',
    });
  });

  it('gives an ended one its whole cost against the threshold', () => {
    const past = view(incident({ endedAt: iso(102), costS: 1920 }));
    expect(fact(past, /^Cost/)).toMatchObject({ lead: 'Cost 32 min', tone: 'alert' });
    const short = view(incident({ endedAt: iso(72), costS: 120 }));
    expect(fact(short, /^Cost/)).toMatchObject({ lead: 'Cost 2 min', tone: 'warn' });
  });

  it('says how much end-of-race slack it used up, and the laps it costs after that', () => {
    const v = view(incident(), {
      plan: { incidents: [{ startedAt: iso(70), costS: 660, slackUsedMin: 10, lapsLost: 11 }] },
    });
    expect(fact(v, /^10 min$/)).toEqual({
      lead: '10 min',
      rest: 'of end-of-race slack used up first, so the cost is about 11 laps',
      tone: 'plain',
    });
    const none = view(incident(), {
      plan: { incidents: [{ startedAt: iso(70), costS: 660, slackUsedMin: 0, lapsLost: 6 }] },
    });
    expect(none.facts.map((f) => f.lead)).toEqual(['~6 laps', 'Cost so far 11 min']);
    const one = view(incident(), {
      plan: { incidents: [{ startedAt: iso(70), costS: 660, slackUsedMin: 10, lapsLost: 1 }] },
    });
    expect(fact(one, /^10 min$/)?.rest).toBe(
      'of end-of-race slack used up first, so the cost is about 1 lap',
    );
  });

  it('says a driver change is due when the next slot has another driver', () => {
    // 15:00 is in slot 2, Ben's second in a row; Tom has slot 3.
    const v = view(incident({ startedAt: iso(180) }), { slots: slots(2, 2, 1) });
    expect(fact(v, /^Driver change/)).toEqual({
      lead: 'Driver change due',
      rest: "after this slot (Ben's 2nd in a row)",
      tone: 'plain',
    });
    const first = view(incident(), { slots: slots(2, 1, 1) });
    expect(fact(first, /^Driver change/)?.rest).toBe('after this slot');
    expect(fact(view(incident(), { slots: slots(2, 2, 1) }), /^Driver change/)).toBe(undefined);
  });
});

describe('driverChangeOf', () => {
  const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
  const d = detail();
  const slots = (...drivers: (number | null)[]): ForecastSlot[] =>
    forecastOf().slots.map((s, i) => ({ ...s, driverId: drivers[i] ?? null }));

  it("finds the incident's slot and counts its place in the driver's run", () => {
    expect(driverChangeOf(iso(180), slots(2, 2, 1), d)).toEqual({ name: 'Ben', nth: 2 });
    expect(driverChangeOf(iso(70), slots(1, 2, 2), d)).toEqual({ name: 'Tom', nth: 1 });
  });

  it('is not due with the same driver next, on the last slot, or in a slot nobody drives', () => {
    expect(driverChangeOf(iso(70), slots(2, 2, 1), d)).toBe(null);
    expect(driverChangeOf(iso(300), slots(2, 2, 1), d)).toBe(null);
    expect(driverChangeOf(iso(70), slots(null, 2, 1), d)).toBe(null);
  });

  it('skips the slots the race end dropped', () => {
    const s = slots(2, 1, 2);
    s[1] = { ...s[1]!, state: 'dropped' };
    expect(driverChangeOf(iso(70), s, d)).toBe(null);
  });
});

describe('ordinal', () => {
  it('writes a count as an ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '103rd',
    ]);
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
