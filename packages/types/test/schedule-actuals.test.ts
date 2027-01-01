import { expect } from 'chai';
import {
  actualsOf,
  correctionTarget,
  NO_ACTUALS,
  parseCorrectionTarget,
  type ActualsCorrectionInput,
  type ActualsInput,
  type ActualsStintInput,
  type ActualsStopInput,
} from '../src/schedule-actuals.js';

const TOM = '1001';
const BEN = '1002';

/** Minutes after 12:00 UTC on race day. */
const at = (min: number) => new Date(Date.UTC(2027, 0, 23, 12, 0, min * 60)).toISOString();

const stint = (
  no: number,
  driverId: string | null,
  from: number,
  to: number | null,
  laps = 30,
): ActualsStintInput => ({
  no,
  driverId,
  startedAt: at(from),
  endedAt: to === null ? null : at(to),
  laps,
});

const stop = (
  from: number,
  to: number | null,
  over: Partial<ActualsStopInput> = {},
): ActualsStopInput => ({
  lap: null,
  enteredAt: at(from),
  exitedAt: to === null ? null : at(to),
  durationS: to === null ? null : (to - from) * 60,
  repairLeftS: null,
  optRepairLeftS: null,
  ...over,
});

/** Samples every 5 s from `from` to `to` minutes. */
const samples = (from: number, to: number) =>
  Array.from({ length: Math.floor(((to - from) * 60) / 5) + 1 }, (_, i) => at(from + (i * 5) / 60));

function input(over: Partial<ActualsInput> = {}): ActualsInput {
  return {
    sessionKey: '9001:2',
    stints: [],
    occupancy: [],
    stops: [],
    tows: [],
    samples: [],
    lapsByDriver: [],
    repairThresholdS: 180,
    members: { [TOM]: { userId: 1, name: 'Tom' }, [BEN]: { userId: 2, name: 'Ben' } },
    live: null,
    now: at(200),
    ...over,
  };
}

const occ = (driverId: string, from: number, to: number | null, driverName = 'x') => ({
  driverId,
  driverName,
  startedAt: at(from),
  endedAt: to === null ? null : at(to),
});

describe('actualsOf', () => {
  it('has nothing before there is a Race session', () => {
    expect(actualsOf(input({ sessionKey: null }))).to.deep.equal(NO_ACTUALS);
  });

  describe('stops (RT1–RT5)', () => {
    it('classes a short stop as ordinary, a long one as a probable repair', () => {
      const { stops } = actualsOf(
        input({ stops: [stop(55, 56), stop(110, 115)], occupancy: [occ(TOM, 0, null)] }),
      );
      expect(stops.map((s) => [s.kind, s.repair?.certainty ?? null])).to.deep.equal([
        ['ordinary', null],
        ['repair', 'probable'],
      ]);
    });

    it('confirms a repair the game reported, even before the threshold passes (RT3, RT4)', () => {
      const { stops } = actualsOf(
        input({ stops: [stop(55, 56, { repairLeftS: 240 })], occupancy: [occ(TOM, 0, null)] }),
      );
      expect(stops[0]).to.deep.include({ kind: 'repair' });
      expect(stops[0].repair).to.deep.equal({ certainty: 'confirmed', leftS: 240, optLeftS: null });
    });

    it('names a driver change from the occupant before the entry and after the exit', () => {
      const { stops } = actualsOf(
        input({ stops: [stop(55, 56)], occupancy: [occ(TOM, 0, 56), occ(BEN, 56, null)] }),
      );
      expect(stops[0].kind).to.equal('driver_change');
      expect(stops[0].change).to.deep.equal({
        from: { userId: 1, name: 'Tom' },
        to: { userId: 2, name: 'Ben' },
      });
    });

    it('counts a stop under way up from its entry, with the live repair time', () => {
      const { stops } = actualsOf(
        input({
          now: at(61),
          live: { driverId: TOM, inPit: { enteredAt: at(60), repairLeftS: 300 } },
        }),
      );
      expect(stops).to.have.length(1);
      expect(stops[0]).to.deep.include({ exitedAt: null, durationS: 60, kind: 'repair' });
      expect(stops[0].repair?.certainty).to.equal('confirmed');
    });

    it('keeps a stop under way a repair as its time left counts down past the threshold (RT3)', () => {
      const { stops } = actualsOf(
        input({
          now: at(61),
          live: { driverId: TOM, inPit: { enteredAt: at(60), repairLeftS: 120, repairPeakS: 240 } },
        }),
      );
      expect(stops[0]).to.deep.include({ kind: 'repair' });
      // The panel's time left is the time left now.
      expect(stops[0].repair).to.deep.equal({ certainty: 'confirmed', leftS: 120, optLeftS: null });
    });

    it('marks the time left an estimate when the game is not reporting it, and keeps the stop confirmed by the peak', () => {
      const { stops, incidents } = actualsOf(
        input({
          now: at(61),
          stops: [stop(60, null, { repairLeftS: 240 })],
          live: {
            driverId: TOM,
            inPit: { enteredAt: at(60), repairLeftS: 95, repairPeakS: 240, repairEstimated: true },
          },
        }),
      );
      expect(stops[0].repair).to.deep.equal({
        certainty: 'confirmed',
        leftS: 95,
        optLeftS: null,
        estimated: true,
      });
      // "Back on track" is now plus the estimate, a fixed time while the estimate counts down.
      expect(incidents[0]).to.deep.include({
        expectedBackAt: new Date(Date.parse(at(61)) + 95_000).toISOString(),
      });
      expect(incidents[0].repair?.estimated).to.equal(true);
    });

    it('does not mark an estimate when the game is reporting the time', () => {
      const { stops, incidents } = actualsOf(
        input({
          now: at(61),
          live: { driverId: TOM, inPit: { enteredAt: at(60), repairLeftS: 300 } },
        }),
      );
      expect(stops[0].repair).to.not.have.property('estimated');
      expect(incidents[0]?.repair ?? {}).to.not.have.property('estimated');
    });

    it('fills the gap at the exit with the stop just recorded, and counts it once when written', () => {
      const just = stop(60, 61, { repairLeftS: 240 });
      const gap = actualsOf(
        input({ now: at(61.2), live: { driverId: TOM, inPit: null, lastStop: just } }),
      );
      expect(gap.stops.map((s) => [s.enteredAt, s.kind])).to.deep.equal([[at(60), 'repair']]);
      const written = actualsOf(
        input({ now: at(62), stops: [just], live: { driverId: TOM, inPit: null, lastStop: just } }),
      );
      expect(written.stops).to.have.length(1);
    });
  });

  describe('a stop during a tow (RT11)', () => {
    const tow = (from: number, to: number | null, confirmed = false) => ({
      startedAt: at(from),
      endedAt: to === null ? null : at(to),
      confirmed,
    });
    const kindOf = (over: Partial<ActualsInput>) => actualsOf(input(over)).stops[0];

    it('is a tow, with no repair, when the game reported none all stay', () => {
      const result = actualsOf(
        input({
          stops: [stop(100, 104, { repairLeftS: 0 })],
          tows: [tow(100, 104)],
          occupancy: [occ(TOM, 0, null)],
        }),
      );
      expect(result.stops[0].kind).to.equal('tow');
      expect(result.stops[0].repair).to.equal(null);
      expect(result.incidents).to.have.length(1);
      expect(result.incidents[0].tow).to.deep.include({ confirmed: false });
      expect(result.incidents[0].repair).to.equal(null);
    });

    it('is a tow when it is short, whatever the game reported', () => {
      const s = kindOf({
        stops: [stop(100, 102)],
        tows: [tow(100, 102, true)],
        occupancy: [occ(TOM, 0, null)],
      });
      expect([s.kind, s.repair]).to.deep.equal(['tow', null]);
    });

    it('is a probable repair when long and the game never reported repair time', () => {
      const s = kindOf({
        stops: [stop(100, 104)],
        tows: [tow(100, 104)],
        occupancy: [occ(TOM, 0, null)],
      });
      expect([s.kind, s.repair?.certainty]).to.deep.equal(['repair', 'probable']);
    });

    it('is a confirmed repair when the game showed more repair time than the threshold', () => {
      const s = kindOf({
        stops: [stop(100, 110, { repairLeftS: 375 })],
        tows: [tow(100, 102)],
        occupancy: [occ(TOM, 0, null)],
      });
      expect([s.kind, s.repair?.certainty]).to.deep.equal(['repair', 'confirmed']);
    });

    it('stays a probable repair when long with nothing reported and no tow (RT2)', () => {
      const s = kindOf({
        stops: [stop(100, 104, { repairLeftS: 0 })],
        occupancy: [occ(TOM, 0, null)],
      });
      expect([s.kind, s.repair?.certainty]).to.deep.equal(['repair', 'probable']);
    });

    it('is not a tow when it does not meet one', () => {
      const s = kindOf({
        stops: [stop(120, 121)],
        tows: [tow(100, 102)],
        occupancy: [occ(TOM, 0, null)],
      });
      expect(s.kind).to.equal('ordinary');
    });

    it('is still a driver change when the driver changed', () => {
      const s = kindOf({
        stops: [stop(100, 104, { repairLeftS: 0 })],
        tows: [tow(100, 104)],
        occupancy: [occ(TOM, 0, 104), occ(BEN, 104, null)],
      });
      expect(s.kind).to.equal('driver_change');
    });

    it('is a tow while under way, with the tow still open', () => {
      const result = actualsOf(
        input({
          now: at(104),
          stints: [stint(1, TOM, 0, 100, 28)],
          tows: [tow(100, null)],
          occupancy: [occ(TOM, 0, null)],
          live: { driverId: TOM, inPit: { enteredAt: at(100), repairLeftS: 0, repairPeakS: 0 } },
        }),
      );
      expect(result.stops.map((s) => [s.kind, s.repair])).to.deep.equal([['tow', null]]);
    });

    it('carries the period on across it for the same driver, and ends it for another', () => {
      const base = {
        stops: [stop(50, 54, { repairLeftS: 0 })],
        tows: [tow(50, 54)],
      };
      const same = actualsOf(
        input({
          ...base,
          stints: [stint(1, TOM, 0, 50, 28), stint(2, TOM, 54, null, 4)],
          occupancy: [occ(TOM, 0, null)],
        }),
      );
      expect(same.periods.map((p) => p.stintNos)).to.deep.equal([[1, 2]]);
      const other = actualsOf(
        input({
          ...base,
          stints: [stint(1, TOM, 0, 50, 28), stint(2, BEN, 54, null, 4)],
          occupancy: [occ(TOM, 0, 54), occ(BEN, 54, null)],
        }),
      );
      expect(other.periods.map((p) => p.stintNos)).to.deep.equal([[1], [2]]);
    });

    it('holds the period running through it while it is under way', () => {
      const { periods } = actualsOf(
        input({
          now: at(52),
          stints: [stint(1, TOM, 0, 50, 28)],
          tows: [tow(50, null)],
          occupancy: [occ(TOM, 0, null)],
          live: { driverId: TOM, inPit: { enteredAt: at(50), repairLeftS: 0, repairPeakS: 0 } },
        }),
      );
      expect(periods.map((p) => [p.slotNo, p.running, p.endedAt])).to.deep.equal([[1, true, null]]);
    });

    it('is set by hand, and "not a repair" gives a tow stop its kind back', () => {
      const long = {
        stops: [stop(100, 104, { repairLeftS: 300 })],
        tows: [tow(100, 104)],
        occupancy: [occ(TOM, 0, null)],
      };
      const fix = (field: 'kind' | 'repair', value: unknown): ActualsCorrectionInput => ({
        target: 'stop',
        key: at(100),
        field,
        value,
        by: 'Ben',
        at: at(300),
      });
      const set = actualsOf(input({ ...long, corrections: [fix('kind', 'tow')] })).stops[0];
      expect([set.kind, set.repair, set.manual?.by]).to.deep.equal(['tow', null, 'Ben']);
      const cleared = actualsOf(input({ ...long, corrections: [fix('repair', false)] })).stops[0];
      expect([cleared.kind, cleared.repair]).to.deep.equal(['tow', null]);
      const apart = actualsOf(
        input({
          stops: [stop(100, 104, { repairLeftS: 300 })],
          occupancy: [occ(TOM, 0, null)],
          corrections: [fix('repair', false)],
        }),
      ).stops[0];
      expect(apart.kind).to.equal('ordinary');
    });
  });

  describe('running periods and slots (T12, T13)', () => {
    it('joins stints across a repair the same driver drives out of', () => {
      const { periods } = actualsOf(
        input({
          stints: [
            stint(1, TOM, 0, 50, 28),
            stint(2, TOM, 56, 110, 30),
            stint(3, BEN, 111, null, 4),
          ],
          stops: [stop(50, 56), stop(110, 111)],
          occupancy: [occ(TOM, 0, 111), occ(BEN, 111, null)],
        }),
      );
      expect(
        periods.map((p) => [p.slotNo, p.driver?.name, p.stintNos, p.laps, p.running]),
      ).to.deep.equal([
        [1, 'Tom', [1, 2], 58, false],
        [2, 'Ben', [3], 4, true],
      ]);
    });

    it('holds the period running through a repair stop its stint ended at (T13)', () => {
      const { periods } = actualsOf(
        input({
          now: at(52),
          stints: [stint(1, TOM, 0, 50, 28)],
          occupancy: [occ(TOM, 0, null)],
          live: { driverId: TOM, inPit: { enteredAt: at(50), repairLeftS: 200, repairPeakS: 300 } },
        }),
      );
      expect(periods.map((p) => [p.slotNo, p.running, p.endedAt])).to.deep.equal([[1, true, null]]);
    });

    it('holds it for a minute after the exit, until the next stint is recorded', () => {
      const race = (now: number, stints: ActualsStintInput[]) =>
        actualsOf(
          input({
            now: at(now),
            stints,
            stops: [stop(50, 56, { repairLeftS: 300 })],
            occupancy: [occ(TOM, 0, null)],
            live: { driverId: TOM, inPit: null },
          }),
        ).periods.map((p) => [p.stintNos, p.running]);
      expect(race(56.5, [stint(1, TOM, 0, 50)])).to.deep.equal([[[1], true]]);
      expect(race(58, [stint(1, TOM, 0, 50)])).to.deep.equal([[[1], false]]);
      expect(race(56.5, [stint(1, TOM, 0, 50), stint(2, TOM, 56, null)])).to.deep.equal([
        [[1, 2], true],
      ]);
    });

    it('does not hold a period through an ordinary stop', () => {
      const { periods } = actualsOf(
        input({
          now: at(50.5),
          stints: [stint(1, TOM, 0, 50)],
          occupancy: [occ(TOM, 0, null)],
          live: {
            driverId: TOM,
            inPit: { enteredAt: at(50), repairLeftS: null, repairPeakS: null },
          },
        }),
      );
      expect(periods[0].running).to.equal(false);
    });

    it('ends a period at a repair that ends in a driver change', () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, 50), stint(2, BEN, 56, null)],
          stops: [stop(50, 56)],
          occupancy: [occ(TOM, 0, 56), occ(BEN, 56, null)],
        }),
      );
      expect(periods.map((p) => p.slotNo)).to.deep.equal([1, 2]);
    });

    it('matches by order, whoever drove: the nth period is slot n', () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, BEN, 0, 55), stint(2, BEN, 56, 110), stint(3, TOM, 111, 165)],
          stops: [stop(55, 56), stop(110, 111)],
          occupancy: [occ(BEN, 0, 111), occ(TOM, 111, null)],
        }),
      );
      expect(periods.map((p) => [p.slotNo, p.driver?.name])).to.deep.equal([
        [1, 'Ben'],
        [2, 'Ben'],
        [3, 'Tom'],
      ]);
    });

    it('names a driver who is not a member by their iRacing name', () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, '4004', 0, null)],
          occupancy: [occ('4004', 0, null, 'Ann Other')],
        }),
      );
      expect(periods[0].driver).to.deep.equal({ userId: null, name: 'Ann Other' });
    });
  });

  describe('gaps (T9)', () => {
    it('finds a hole in the samples and marks the period it touched', () => {
      const { gaps, periods } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, 55), stint(2, BEN, 56, 110)],
          stops: [stop(55, 56)],
          samples: [...samples(0, 70), ...samples(75, 110)],
        }),
      );
      expect(gaps).to.have.length(1);
      expect(gaps[0]).to.include({ from: at(70), to: at(75), durationS: 300 });
      expect(periods.map((p) => p.affectedByGap)).to.deep.equal([false, true]);
    });
  });

  describe('incidents (A6a, A6b, A7; Docs/Specs/schedule-off-plan.md §1)', () => {
    const trouble = (
      status: 'slow' | 'off_track' | 'stopped' | 'towing',
      from: number,
      to: number | null,
    ) => ({ status, startedAt: at(from), endedAt: to === null ? null : at(to) });
    /** A rise in the incident count at `min` minutes (and `s` seconds). */
    const rise = (min: number, s = 0) => ({ ts: at(min + s / 60) });

    it('is contact when the count rises and the car runs into trouble within 10 s', () => {
      const { incidents } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, null)],
          incidentCounts: [rise(80)],
          troubles: [trouble('off_track', 80 + 5 / 60, 81), trouble('slow', 81, 83)],
          lapCompletions: [at(10), at(20), at(30)],
        }),
      );
      expect(incidents).to.deep.equal([
        {
          startedAt: at(80),
          endedAt: at(83),
          costS: 180,
          trigger: 'contact',
          stint: { no: 1, minutesIn: 80, lap: 4 },
          tow: null,
          repair: null,
          expectedBackAt: null,
        },
      ]);
    });

    it('is nothing for a count rise alone, slow running alone, or trouble after 10 s', () => {
      const none = (over: Partial<ActualsInput>) => actualsOf(input(over)).incidents;
      expect(none({ incidentCounts: [rise(80)] })).to.deep.equal([]);
      expect(none({ troubles: [trouble('slow', 80, 82)] })).to.deep.equal([]);
      expect(
        none({ incidentCounts: [rise(80)], troubles: [trouble('slow', 80 + 11 / 60, 82)] }),
      ).to.deep.equal([]);
    });

    it('joins the tow and the repair stop after it, and ends at the pit exit', () => {
      const { incidents } = actualsOf(
        input({
          incidentCounts: [rise(80)],
          troubles: [trouble('stopped', 80, 81)],
          tows: [{ startedAt: at(81), endedAt: at(83), confirmed: true }],
          stops: [stop(83, 113, { repairLeftS: 1500 })],
        }),
      );
      expect(incidents).to.have.length(1);
      expect(incidents[0]).to.deep.include({
        startedAt: at(80),
        endedAt: at(113),
        costS: 33 * 60,
        trigger: 'contact',
        tow: { durationS: 120, confirmed: true },
        repair: { stopEnteredAt: at(83), durationS: 1800, leftS: 1500 },
      });
    });

    it('starts another incident for a repair more than 10 minutes after the last', () => {
      const { incidents } = actualsOf(
        input({
          tows: [{ startedAt: at(80), endedAt: at(82), confirmed: true }],
          stops: [stop(93, 98)],
        }),
      );
      expect(incidents.map((i) => [i.trigger, i.startedAt])).to.deep.equal([
        ['tow', at(80)],
        ['repair', at(93)],
      ]);
    });

    it("runs while the car is in the pits, costing time so far, back when the game's repair time says", () => {
      const { incidents } = actualsOf(
        input({
          tows: [{ startedAt: at(180), endedAt: at(182), confirmed: true }],
          stops: [stop(182, null, { repairLeftS: 600 })],
          live: { driverId: TOM, inPit: { enteredAt: at(182), repairLeftS: 600 } },
        }),
      );
      expect(incidents[0]).to.deep.include({
        endedAt: null,
        costS: 20 * 60,
        expectedBackAt: at(210),
      });
    });

    it('keeps the confirmed tow when an inferred one covers the same time', () => {
      const { incidents } = actualsOf(
        input({
          tows: [
            { startedAt: at(80), endedAt: at(82), confirmed: false },
            { startedAt: at(80), endedAt: at(81), confirmed: true },
          ],
        }),
      );
      expect(incidents.map((i) => i.tow)).to.deep.equal([{ durationS: 60, confirmed: true }]);
    });
  });

  describe('the current driver (T2)', () => {
    it('is the occupant while live, unconfirmed with none, and nothing once the session ends', () => {
      expect(
        actualsOf(input({ live: { driverId: BEN, inPit: null } })).currentDriver,
      ).to.deep.equal({
        userId: 2,
        name: 'Ben',
      });
      expect(actualsOf(input({ live: { driverId: null, inPit: null } })).currentDriver).to.equal(
        'unconfirmed',
      );
      expect(actualsOf(input()).currentDriver).to.equal(null);
    });
  });

  it('gives laps per driver (T3)', () => {
    const { lapsByDriver } = actualsOf(
      input({
        lapsByDriver: [
          { driverId: TOM, driverName: 'Tom K', laps: 58 },
          { driverId: '4004', driverName: 'Ann Other', laps: 12 },
        ],
      }),
    );
    expect(lapsByDriver).to.deep.equal([
      { driver: { userId: 1, name: 'Tom' }, laps: 58 },
      { driver: { userId: null, name: 'Ann Other' }, laps: 12 },
    ]);
  });

  describe('hand corrections (Docs/Specs/schedule-corrections.md)', () => {
    const fix = (
      target: 'stint' | 'stop' | 'period',
      key: string,
      field: ActualsCorrectionInput['field'],
      value: unknown,
    ): ActualsCorrectionInput => ({ target, key, field, value, by: 'Ben', at: at(300) });
    const byId = { 1: 'Tom', 2: 'Ben', 3: 'Ann' };

    it('changes nothing without corrections', () => {
      const plain = input({ stints: [stint(1, TOM, 0, 50)] });
      expect(actualsOf({ ...plain, corrections: [] }).periods).to.deep.equal(
        actualsOf(plain).periods,
      );
    });

    it("sets a stint's driver, regrouping the periods, and marks it manual", () => {
      // Tom's two stints across a repair are one period; correcting the second to Ben splits them.
      const base = input({
        stints: [stint(1, TOM, 0, 50), stint(2, TOM, 56, 110)],
        stops: [stop(50, 56)],
        occupancy: [occ(TOM, 0, null)],
        membersById: byId,
      });
      expect(actualsOf(base).periods).to.have.length(1);
      const { periods } = actualsOf({ ...base, corrections: [fix('stint', '2', 'driver', 2)] });
      expect(periods.map((p) => [p.slotNo, p.driver?.name])).to.deep.equal([
        [1, 'Tom'],
        [2, 'Ben'],
      ]);
      expect(periods[1].manual.driver).to.deep.equal({ by: 'Ben', at: at(300) });
    });

    it('names a corrected driver who has no iRacing account', () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, 50)],
          membersById: byId,
          corrections: [fix('stint', '1', 'driver', 3)],
        }),
      );
      expect(periods[0].driver).to.deep.equal({ userId: 3, name: 'Ann' });
    });

    it("replaces a stint's times (T6)", () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, 50)],
          corrections: [fix('stint', '1', 'end', at(52))],
        }),
      );
      expect(periods[0].endedAt).to.equal(at(52));
      expect(periods[0].stints[0].manual.end).to.deep.equal({ by: 'Ben', at: at(300) });
    });

    it('puts a stint in the slot it was moved to, leaving the others in order (T14)', () => {
      const { periods } = actualsOf(
        input({
          stints: [stint(1, TOM, 0, 50), stint(2, BEN, 51, 100), stint(3, TOM, 101, 150)],
          stops: [stop(50, 51), stop(100, 101)],
          occupancy: [occ(TOM, 0, 51), occ(BEN, 51, 101), occ(TOM, 101, null)],
          corrections: [fix('stint', '2', 'slot', 5)],
        }),
      );
      expect(periods.map((p) => [p.stintNos[0], p.slotNo])).to.deep.equal([
        [1, 1],
        [2, 5],
        [3, 2],
      ]);
      expect(periods[1].manual.slot).to.exist;
    });

    it("sets a stop's kind, or clears a repair, by hand (RT8)", () => {
      const long = stop(50, 58);
      const base = input({ stops: [long], occupancy: [occ(TOM, 0, null)] });
      expect(actualsOf(base).stops[0].kind).to.equal('repair');
      const cleared = actualsOf({
        ...base,
        corrections: [fix('stop', long.enteredAt, 'repair', false)],
      });
      expect(cleared.stops[0]).to.deep.include({ kind: 'ordinary', repair: null });
      expect(cleared.stops[0].manual).to.deep.equal({ by: 'Ben', at: at(300) });
      const set = actualsOf({
        ...base,
        corrections: [fix('stop', long.enteredAt, 'kind', 'driver_change')],
      });
      expect(set.stops[0].kind).to.equal('driver_change');
    });

    it('takes the planned spotter unless corrected (T5, as the owner decided)', () => {
      const base = input({
        stints: [stint(1, TOM, 0, 50)],
        plannedSpotters: { 1: 2 },
        membersById: byId,
      });
      expect(actualsOf(base).periods[0].spotter).to.deep.equal({
        driver: { userId: 2, name: 'Ben' },
        manual: null,
      });
      const { periods } = actualsOf({ ...base, corrections: [fix('period', '1', 'spotter', 3)] });
      expect(periods[0].spotter).to.deep.equal({
        driver: { userId: 3, name: 'Ann' },
        manual: { by: 'Ben', at: at(300) },
      });
    });
  });
});

describe('correction targets', () => {
  it('round-trips a stop key that holds colons', () => {
    const key = { target: 'stop', key: '2027-01-23T13:00:00.000Z', field: 'kind' } as const;
    expect(correctionTarget(key)).to.equal('stop:2027-01-23T13:00:00.000Z:kind');
    expect(parseCorrectionTarget(correctionTarget(key))).to.deep.equal(key);
  });

  it('reads anything else as no correction', () => {
    expect(parseCorrectionTarget('slot:7:driver')).to.equal(null);
    expect(parseCorrectionTarget('stint:7:colour')).to.equal(null);
    expect(parseCorrectionTarget(null)).to.equal(null);
  });
});

describe('actualsOf, one stop under two entry times', () => {
  // A stop under way takes its entry from the pit event, its finished record from the telemetry frame.
  const noted = (seconds: number) => at(20 + seconds / 60);
  const mark = (key: string, field: 'kind' | 'repair', value: unknown, minute = 21) => ({
    target: 'stop' as const,
    key,
    field,
    value,
    by: 'Tom',
    at: at(minute),
  });

  it('keeps a correction made while the car was in the pits', () => {
    const result = actualsOf(
      input({
        stops: [stop(20, 28)],
        corrections: [mark(noted(3), 'kind', 'ordinary')],
      }),
    );

    expect(result.stops[0]).to.include({ kind: 'ordinary' });
    expect(result.stops[0]!.manual).to.not.equal(null);
  });

  it('takes the newest of two corrections of the same stop', () => {
    const result = actualsOf(
      input({
        stops: [stop(20, 28)],
        corrections: [mark(noted(3), 'kind', 'ordinary', 21), mark(at(20), 'kind', 'repair', 30)],
      }),
    );

    expect(result.stops[0]!.kind).to.equal('repair');
  });

  it('shows a stop once while the live entry and the record differ by seconds', () => {
    const result = actualsOf(
      input({
        stops: [stop(20, null)],
        live: { driverId: null, inPit: { enteredAt: noted(2), repairLeftS: null } },
        now: at(21),
      }),
    );

    expect(result.stops).to.have.length(1);
  });

  it('applies a correction to a stop still under way', () => {
    const result = actualsOf(
      input({
        live: { driverId: null, inPit: { enteredAt: at(20), repairLeftS: null } },
        corrections: [mark(at(20), 'repair', true)],
        now: at(25),
      }),
    );

    expect(result.stops[0]!.manual).to.include({ by: 'Tom' });
    expect(result.stops[0]!.repair).to.include({ certainty: 'confirmed' });
  });

  it('marks a guessed repair confirmed when someone says it is one', () => {
    const result = actualsOf(
      input({ stops: [stop(20, 28)], corrections: [mark(at(20), 'repair', true)] }),
    );

    expect(result.stops[0]!.repair).to.include({ certainty: 'confirmed' });
    expect(result.stops[0]!.kind).to.equal('repair');
  });

  it('keeps a driver change a driver change when its repair is confirmed', () => {
    const result = actualsOf(
      input({
        stops: [stop(20, 28)],
        occupancy: [occ(TOM, 0, 27), occ(BEN, 27, null)],
        corrections: [mark(at(20), 'repair', true)],
      }),
    );

    expect(result.stops[0]).to.include({ kind: 'driver_change' });
    expect(result.stops[0]!.repair).to.include({ certainty: 'confirmed' });
  });
});
