import { expect } from 'chai';
import { NO_ACTUALS, type ActualPeriod, type ActualStop } from '../src/schedule-actuals.js';
import { forecastOf, type ForecastInput, type ForecastLap } from '../src/schedule-forecast.js';

// One race throughout: 4 h from 12:00Z, 60 min stints at a planned 2:00 lap, so a slot is 30 laps.
const TOM = 1;
const BEN = 2;
const ERIC = 3;
const T0 = Date.UTC(2027, 0, 23, 12, 0);
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

const period = (over: Partial<ActualPeriod> = {}): ActualPeriod => ({
  slotNo: 1,
  driver: { userId: TOM, name: 'Tom' },
  startedAt: at(0),
  endedAt: null,
  laps: 0,
  stintNos: [1],
  running: true,
  affectedByGap: false,
  spotter: { driver: null, manual: null },
  manual: {},
  stints: [],
  ...over,
});

const stop = (over: Partial<ActualStop> = {}): ActualStop => ({
  lap: 14,
  enteredAt: at(29),
  exitedAt: null,
  durationS: 60,
  kind: 'ordinary',
  repair: null,
  change: null,
  manual: null,
  ...over,
});

/** `n` laps valid for pace at `ms` each, numbered from `from`. */
const laps = (n: number, ms: number, from = 1): ForecastLap[] =>
  Array.from({ length: n }, (_, i) => ({
    lap: from + i,
    lapTimeMs: ms,
    validForPace: true,
    completedAt: at(from + i),
  }));

const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
  settings: { startsAt: at(0), durationMin: 240, stintMin: 60, lapTimeMs: 120_000, offPlanMin: 10 },
  members: [
    { userId: TOM, name: 'Tom', availability: {}, fairShareOptOut: false },
    { userId: BEN, name: 'Ben', availability: {}, fairShareOptOut: false },
    { userId: ERIC, name: 'Eric', availability: {}, fairShareOptOut: false },
  ],
  positions: [
    { slotNo: 1, role: 'driver', userId: TOM },
    { slotNo: 1, role: 'spotter', userId: BEN },
    { slotNo: 2, role: 'driver', userId: BEN },
    { slotNo: 2, role: 'spotter', userId: TOM },
    { slotNo: 3, role: 'driver', userId: TOM },
    { slotNo: 3, role: 'spotter', userId: ERIC },
    { slotNo: 4, role: 'driver', userId: BEN },
  ],
  actuals: null,
  laps: [],
  race: { startedAt: at(0), endAt: at(240), endSource: 'session' },
  ended: false,
  now: at(0),
  ...over,
});

/** A race 65 min in: slot 1 driven by Tom (30 laps), nothing under way. */
const afterSlotOne = (over: Partial<ForecastInput> = {}) =>
  input({
    actuals: {
      ...NO_ACTUALS,
      session: '9001:2',
      periods: [period({ endedAt: at(65), laps: 30, running: false })],
      lapsByDriver: [{ driver: { userId: TOM, name: 'Tom' }, laps: 30 }],
    },
    now: at(65),
    ...over,
  });

const times = (f: ReturnType<typeof forecastOf>) =>
  f.slots.map((s) => [s.slotNo, s.state, s.start.slice(11, 16), s.end.slice(11, 16)]);

describe('forecastOf', () => {
  describe('the working lap time (T8)', () => {
    it('averages the last 10 laps valid for pace', () => {
      const mixed = [
        ...laps(5, 200_000),
        { lap: 6, lapTimeMs: 300_000, validForPace: false, completedAt: at(6) },
        ...laps(10, 110_000, 7),
      ];
      const f = forecastOf(afterSlotOne({ laps: mixed }));
      expect(f.lapTime).to.include({ workingMs: 110_000, source: 'observed' });
    });

    it('stands on the planned lap time with fewer than 3 valid laps', () => {
      const f = forecastOf(afterSlotOne({ laps: laps(2, 110_000) }));
      expect(f.lapTime).to.include({ workingMs: 120_000, source: 'planned' });
    });
  });

  it('says whether the schedule is on plan (Docs/Specs/schedule-off-plan.md §2)', () => {
    // Slot 1 ran 5 min long: the next slot starts 5 min late, within the 10 min threshold.
    expect(forecastOf(afterSlotOne()).plan).to.deep.include({
      state: 'on',
      driftMin: 5,
      thresholdMin: 10,
    });
  });

  it("plans from the plan's own slots once it is re-timed (Docs/Specs/schedule-replan.md §1)", () => {
    const slotPlan = [
      { n: 1, startMin: 0, endMin: 65 },
      { n: 2, startMin: 65, endMin: 125 },
      { n: 3, startMin: 125, endMin: 185 },
      { n: 4, startMin: 185, endMin: 240 },
    ];
    const f = forecastOf(afterSlotOne({ settings: { ...input().settings, slotPlan } }));
    expect(f.slots[1]).to.include({ plannedStart: at(65), diffMin: 0 });
    expect(f.plan.driftMin).to.equal(0);
  });

  it('projects the team total from the overall average, pit time included (§2)', () => {
    // 30 laps in 65 min: 130 s a lap overall, so 175 min left gives 80 more.
    const f = forecastOf(afterSlotOne());
    expect(f.lapTime.averageMs).to.equal(130_000);
    expect(f.projectedLaps).to.equal(110);
  });

  it('gives a driven or running slot to whoever drove it, not the plan (T13)', () => {
    const ben = { userId: BEN, name: 'Ben' };
    const f = forecastOf(
      afterSlotOne({
        actuals: {
          ...NO_ACTUALS,
          session: '9001:2',
          periods: [
            period({ driver: ben, endedAt: at(60), laps: 30, running: false }),
            period({ slotNo: 2, driver: { userId: ERIC, name: 'Eric' }, startedAt: at(61) }),
          ],
        },
      }),
    );
    expect(f.slots.slice(0, 3).map((s) => s.driverId)).to.deep.equal([BEN, ERIC, TOM]);
  });

  it('keeps the planned driver for a slot driven by someone who is not a member', () => {
    const f = forecastOf(
      afterSlotOne({
        actuals: {
          ...NO_ACTUALS,
          session: '9001:2',
          periods: [period({ driver: { userId: null, name: 'Guest' }, running: false })],
        },
      }),
    );
    expect(f.slots[0]!.driverId).to.equal(TOM);
  });

  describe('slots at the working lap time (F3, F6)', () => {
    it('chains the slots ahead at 30 laps each, and gives the difference from the plan', () => {
      // 1:50 laps: a slot lasts 55 min.
      const f = forecastOf(afterSlotOne({ laps: laps(10, 110_000) }));
      expect(times(f)).to.deep.equal([
        [1, 'done', '12:00', '13:05'],
        [2, 'ahead', '13:05', '14:00'],
        [3, 'ahead', '14:00', '14:55'],
        [4, 'ahead', '14:55', '15:50'],
        [5, 'added', '15:50', '16:00'],
      ]);
      expect(f.slots.map((s) => s.diffMin)).to.deep.equal([0, 5, 0, -5, null]);
      expect(f.slots[4]).to.include({ driverId: null, spotterId: null, plannedStart: null });
    });

    it('shortens the slot that crosses the race end and drops the ones after it (A9)', () => {
      // 2:30 laps: a slot lasts 75 min.
      const f = forecastOf(afterSlotOne({ laps: laps(10, 150_000) }));
      expect(times(f)).to.deep.equal([
        [1, 'done', '12:00', '13:05'],
        [2, 'ahead', '13:05', '14:20'],
        [3, 'ahead', '14:20', '15:35'],
        [4, 'ahead', '15:35', '16:00'],
      ]);
      const shorter = forecastOf(
        afterSlotOne({
          laps: laps(10, 150_000),
          race: { startedAt: at(0), endAt: at(210), endSource: 'session' },
        }),
      );
      expect(times(shorter).slice(2)).to.deep.equal([
        [3, 'ahead', '14:20', '15:30'],
        [4, 'dropped', '15:30', '15:30'],
      ]);
    });

    it("counts the race from the Race session's start, not the plan's", () => {
      const f = forecastOf(
        input({ race: { startedAt: at(7), endAt: at(247), endSource: 'session' } }),
      );
      expect(f.raceStart).to.equal(at(7));
      expect(f.raceEnd).to.deep.equal({ at: at(247), source: 'session' });
    });
  });

  describe('the slot under way', () => {
    const running = (over: Partial<ForecastInput> = {}) =>
      input({
        actuals: {
          ...NO_ACTUALS,
          session: '9001:2',
          periods: [period({ laps: 14 })],
          lapsByDriver: [{ driver: { userId: TOM, name: 'Tom' }, laps: 14 }],
        },
        now: at(30),
        ...over,
      });

    it('ends after its remaining laps at the working lap time', () => {
      // 16 laps left at 2:00.
      expect(times(forecastOf(running()))[0]).to.deep.equal([1, 'running', '12:00', '13:02']);
    });

    it("waits in the pits for the game's repair time, else moves with the clock (RT7)", () => {
      const withStop = (s: ActualStop, now: number) =>
        forecastOf(
          running({
            now: at(now),
            actuals: { ...running().actuals!, stops: [s] },
          }),
        ).slots[0]!.end.slice(11, 16);
      const repair = { certainty: 'confirmed' as const, leftS: 300, optLeftS: null };
      expect(withStop(stop({ kind: 'repair', repair }), 30)).to.equal('13:07');
      expect(withStop(stop(), 30)).to.equal('13:02');
      expect(withStop(stop(), 40)).to.equal('13:12');
    });
  });

  it('drops a slot a correction skipped, and every slot after End race', () => {
    const gap = forecastOf(
      afterSlotOne({
        actuals: {
          ...afterSlotOne().actuals!,
          periods: [
            period({ endedAt: at(65), laps: 30, running: false }),
            period({ slotNo: 3, startedAt: at(66), endedAt: at(120), running: false }),
          ],
        },
        now: at(120),
      }),
    );
    expect(times(gap).slice(0, 3)).to.deep.equal([
      [1, 'done', '12:00', '13:05'],
      [2, 'dropped', '13:05', '13:05'],
      [3, 'done', '13:06', '14:00'],
    ]);
    const ended = forecastOf(afterSlotOne({ ended: true }));
    expect(ended.slots.map((s) => s.state)).to.deep.equal([
      'done',
      'dropped',
      'dropped',
      'dropped',
    ]);
    expect(ended.projectedLaps).to.equal(30);
    expect(ended.nextTurn).to.equal(null);
  });

  describe('the next turn and duties (F1, F2)', () => {
    it("names the turn after the current driver's, which may run over several slots", () => {
      const doubled = input({
        positions: input().positions.map((p) =>
          p.slotNo === 2 && p.role === 'driver' ? { ...p, userId: TOM } : p,
        ),
        actuals: { ...NO_ACTUALS, session: '9001:2', periods: [period()] },
        now: at(10),
      });
      // Slots 1–3 are all Tom's: one turn, so the next is Ben's.
      expect(forecastOf(doubled).nextTurn).to.deep.include({ driverId: BEN, slotNo: 4 });
      expect(forecastOf(input({ race: null })).nextTurn).to.deep.include({
        driverId: TOM,
        slotNo: 1,
      });
    });

    it("gives each member's next turn and spotting slot", () => {
      const f = forecastOf(afterSlotOne());
      expect(f.members).to.deep.equal([
        { userId: TOM, nextDrive: f.slots[2]!.start, nextSpot: f.slots[1]!.start },
        { userId: BEN, nextDrive: f.slots[1]!.start, nextSpot: null },
        { userId: ERIC, nextDrive: null, nextSpot: f.slots[2]!.start },
      ]);
    });
  });

  describe('the fair share (T4, F4, F5)', () => {
    it('divides the projected total by the roster, standing in for the registered drivers', () => {
      const f = forecastOf(afterSlotOne());
      // ceil(110 / 3 × 0.25) = 10.
      expect(f.fairShare).to.include({ value: 10, driverCount: 3, standIn: true });
      const tom = f.fairShare.drivers[0]!;
      // 30 laps now, and slot 3 still to come: 60 min at 2:00.
      expect(tom).to.include({ lapsNow: 30, projected: 60, needed: 0, warning: false });
      const eric = f.fairShare.drivers[2]!;
      expect(eric).to.include({ lapsNow: 0, projected: 0, needed: 10, warning: true });
    });

    it('counts the drivers seen in the car when there are more, with a row for a non-member', () => {
      const f = forecastOf(
        afterSlotOne({
          actuals: {
            ...afterSlotOne().actuals!,
            lapsByDriver: [
              { driver: { userId: TOM, name: 'Tom' }, laps: 20 },
              { driver: { userId: BEN, name: 'Ben' }, laps: 4 },
              { driver: { userId: ERIC, name: 'Eric' }, laps: 3 },
              { driver: { userId: null, name: 'Guest' }, laps: 3 },
            ],
          },
        }),
      );
      expect(f.fairShare).to.include({ driverCount: 4, standIn: false });
      expect(f.fairShare.drivers.at(-1)).to.include({
        userId: null,
        name: 'Guest',
        lapsNow: 3,
        availableH: null,
      });
    });

    it('stops warning about a driver opted out', () => {
      const f = forecastOf(
        afterSlotOne({
          members: input().members.map((m) =>
            m.userId === ERIC ? { ...m, fairShareOptOut: true } : m,
          ),
        }),
      );
      expect(f.fairShare.drivers[2]).to.include({ optedOut: true, warning: false });
    });

    it('counts the race hours still ahead a member has not ruled out', () => {
      // From 13:05 to 16:00 is 2 h 55; Eric can't make 14:00–15:00.
      const f = forecastOf(
        afterSlotOne({
          members: input().members.map((m) =>
            m.userId === ERIC ? { ...m, availability: { [at(120)]: 'hard' } } : m,
          ),
        }),
      );
      expect(f.fairShare.drivers.map((d) => d.availableH)).to.deep.equal([2.9, 2.9, 1.9]);
    });
  });

  describe('before the race', () => {
    it('is the plan: its times, its lap time and every slot ahead', () => {
      const f = forecastOf(input({ race: null }));
      expect(f).to.deep.include({ basis: 'plan', projectedLaps: 120 });
      expect(f.raceStart).to.equal(at(0));
      expect(f.raceEnd).to.deep.equal({ at: at(240), source: 'plan' });
      expect(times(f).map((t) => t[1])).to.deep.equal(['ahead', 'ahead', 'ahead', 'ahead']);
      expect(f.slots.map((s) => s.diffMin)).to.deep.equal([0, 0, 0, 0]);
      expect(f.fairShare.value).to.equal(10);
    });

    it('counts from the race clock without a start time', () => {
      const f = forecastOf(
        input({ race: null, settings: { ...input().settings, startsAt: null } }),
      );
      expect(f.slots[1]).to.include({ start: '1970-01-01T01:00:00.000Z', diffMin: null });
    });
  });

  it('has no fair share and keeps the stint length without any lap time', () => {
    const f = forecastOf(input({ race: null, settings: { ...input().settings, lapTimeMs: null } }));
    expect(f.lapTime.workingMs).to.equal(null);
    expect(f.fairShare.value).to.equal(null);
    expect(times(f)[1]).to.deep.equal([2, 'ahead', '13:00', '14:00']);
  });
});
