// Contract: pg@8 Pool.query(text, values) resolves { rows } (aggregates as strings), as the pool's other tests assume.
import { expect } from 'chai';
import type { Pool } from 'pg';
import { restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import type { ScheduleBundle, ScheduleRow } from '../../dao/schedules.dao.js';
import type { SessionContext } from '../session-context.js';
import { ScheduleActualsService } from './actuals-service.js';

const TOM = 1;
const BEN = 2;
const at = (min: number) => new Date(Date.UTC(2027, 0, 23, 12, min));

const row = (over: Partial<ScheduleRow> = {}): ScheduleRow =>
  ({
    id: 4,
    linkState: 'linked',
    sessionBase: '9001',
    carIdx: 7,
    repairThresholdS: 180,
    raceEndedAt: null,
    ...over,
  }) as ScheduleRow;

describe('ScheduleActualsService', () => {
  let query: SinonStub;
  let get: SinonStub;
  let detail: SinonStub;
  let correctionsOf: SinonStub;
  let correct: SinonStub;
  let notifyActuals: SinonStub;
  let context: SessionContext | null;
  let service: ScheduleActualsService;

  /** Answers each read by the table its SQL names. */
  const answer = (tables: Record<string, unknown[]>) =>
    query.callsFake(async (sql: string) => {
      for (const [needle, rows] of Object.entries(tables))
        if (sql.includes(needle)) return { rows };
      return { rows: [] };
    });

  beforeEach(() => {
    query = stub().resolves({ rows: [] });
    get = stub().resolves({
      members: [
        { userId: TOM, name: 'Tom' },
        { userId: BEN, name: 'Ben' },
      ],
      positions: [{ slotNo: 1, role: 'spotter', userId: BEN }],
    });
    detail = stub().resolves({ row: row() } as ScheduleBundle);
    correctionsOf = stub().resolves({ rows: [], names: new Map() });
    correct = stub().resolves();
    notifyActuals = stub();
    context = null;
    service = new ScheduleActualsService(
      'postgres://unused',
      {
        schedules: { get, correct },
        dao: {
          detail,
          correctionsOf,
          iracingIdsOf: stub().resolves(
            new Map([
              ['1001', TOM],
              ['1002', BEN],
            ]),
          ),
        },
        session: () => context,
        notifyActuals,
        logger: { warn: stub() } as never,
        now: () => at(200).getTime(),
      },
      () => ({ query, on: stub(), end: stub() }) as unknown as Pool,
    );
  });

  afterEach(() => restore());

  it(`should have nothing for an unlinked schedule, or before the Race session ${TestTypes.ORCHESTRATION}`, async () => {
    detail.resolves({ row: row({ linkState: 'none', sessionBase: null }) });
    expect((await service.actualsFor(4, TOM)).session).to.equal(null);
    detail.resolves({ row: row() });
    expect((await service.actualsFor(4, TOM)).session).to.equal(null);
    expect(query.firstCall.args[1]).to.deep.equal(['9001:%']);
  });

  it(`should read the Race session's records for the team's car and work them out ${TestTypes.EXTERNAL}`, async () => {
    answer({
      // The laps-per-driver read also names car_occupancy and stints, so it is matched first.
      'driver_name) AS driver_name': [
        { driver_id: '1001', driver_name: 'T', seconds: '3000', stints: '1', laps: '28' },
      ],
      'FROM sessions': [{ session_key: '9001:2' }],
      'SELECT s.stint_no': [
        { stint_no: 1, driver_id: '1001', started_at: at(0), ended_at: at(50), laps: '28' },
        { stint_no: 2, driver_id: '1002', started_at: at(56), ended_at: null, laps: 4 },
      ],
      'FROM car_occupancy': [
        { driver_id: '1001', driver_name: 'T', started_at: at(0), ended_at: at(56) },
        { driver_id: '1002', driver_name: 'B', started_at: at(56), ended_at: null },
      ],
      'FROM pit_stops': [
        {
          lap: 28,
          entered_at: at(50),
          exited_at: at(56),
          duration_s: 360,
          repair_left_at_entry: null,
          opt_repair_left_at_entry: null,
        },
      ],
    });
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.session).to.equal('9001:2');
    expect(actuals.periods.map((p) => [p.slotNo, p.driver?.name, p.laps])).to.deep.equal([
      [1, 'Tom', 28],
      [2, 'Ben', 4],
    ]);
    expect(actuals.stops[0]).to.deep.include({ kind: 'driver_change' });
    expect(actuals.lapsByDriver).to.deep.equal([
      { driver: { userId: TOM, name: 'Tom' }, laps: 28 },
    ]);
    // The slot's planned spotter counts until someone corrects it (T5).
    expect(actuals.periods[0]!.spotter).to.deep.equal({
      driver: { userId: BEN, name: 'Ben' },
      manual: null,
    });
    // Every read is for the Race session and the team's car.
    for (const call of query.args.slice(1))
      expect(call[1].slice(0, 2)).to.deep.equal(['9001:2', 7]);
  });

  it(`should find contact from the incident count and the trouble after it ${TestTypes.ORCHESTRATION}`, async () => {
    answer({
      'FROM sessions': [{ session_key: '9001:2' }],
      'SELECT s.stint_no': [
        { stint_no: 1, driver_id: '1001', started_at: at(0), ended_at: null, laps: 9 },
      ],
      'FROM car_incidents': [{ ts: at(50) }],
      // Entering a trouble status opens an interval, the next status change closes it.
      "AND type LIKE '%:status_change'": [
        { ts: new Date(at(50).getTime() + 3_000), payload: { from: 'racing', to: 'off_track' } },
        { ts: at(51), payload: { from: 'off_track', to: 'slow' } },
        { ts: at(53), payload: { from: 'slow', to: 'racing' } },
      ],
      'SELECT lap, lap_time, valid_for_pace': [10, 20, 30].map((min, i) => ({
        lap: i + 1,
        lap_time: 600,
        valid_for_pace: true,
        completed_at: at(min),
      })),
    });
    const { incidents } = await service.actualsFor(4, TOM);
    expect(incidents).to.deep.equal([
      {
        startedAt: at(50).toISOString(),
        endedAt: at(53).toISOString(),
        costS: 180,
        trigger: 'contact',
        stint: { no: 1, minutesIn: 50, lap: 4 },
        tow: null,
        repair: null,
        expectedBackAt: null,
      },
    ]);
  });

  it(`should read up to End race once the race is over, frozen, with nothing live ${TestTypes.ORCHESTRATION}`, async () => {
    detail.resolves({ row: row({ raceEndedAt: at(150) }) });
    answer({
      'FROM sessions': [{ session_key: '9001:2' }],
      'SELECT s.stint_no': [
        { stint_no: 1, driver_id: '1001', started_at: at(100), ended_at: null, laps: 9 },
      ],
      'FROM pit_stops': [
        {
          lap: 9,
          entered_at: at(140),
          exited_at: null,
          duration_s: null,
          repair_left_at_entry: null,
          opt_repair_left_at_entry: null,
        },
      ],
    });
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.currentDriver).to.equal(null);
    // What was still open at End race closes then, however late the page reads it.
    expect(actuals.periods[0]).to.deep.include({
      endedAt: at(150).toISOString(),
      running: false,
    });
    expect(actuals.stops[0]).to.deep.include({ exitedAt: at(150).toISOString(), durationS: 600 });
    const stints = query.args.find(([sql]) => String(sql).includes('SELECT s.stint_no'))!;
    expect(stints[1][2]).to.deep.equal(at(150));
  });

  it(`should give the live driver and the stop under way while the session runs ${TestTypes.ORCHESTRATION}`, async () => {
    answer({
      'FROM sessions': [{ session_key: '9001:2' }],
      "type LIKE '%:pit_entry'": [{ ts: at(198), type: 'hero:pit_entry' }],
    });
    context = {
      key: '9001:2',
      pipeline: {
        cars: { occupantId: () => '1002' },
        analysisOf: () => ({
          strategy: {
            snapshot: () => ({ pit: { service: { repairLeft: 240 } } }),
            openPit: () => null,
            lastPitStop: () => null,
          },
        }),
      },
      race: { getSnapshot: () => ({ field: { 7: { onPitRoad: true } } }) },
    } as unknown as SessionContext;
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.currentDriver).to.deep.equal({ userId: BEN, name: 'Ben' });
    expect(actuals.stops.at(-1)).to.deep.include({
      exitedAt: null,
      durationS: 120,
      kind: 'repair',
    });
  });

  /** The live session with the team's car on or off pit road, and its strategy engine's stops. */
  const liveContext = (
    onPitRoad: boolean,
    strategy: {
      repairLeft?: number;
      heldRepair?: { leftS: number; optLeftS: number };
      openPit?: unknown;
      lastPitStop?: unknown;
    },
  ) =>
    ({
      key: '9001:2',
      pipeline: {
        cars: { occupantId: () => '1002' },
        analysisOf: () => ({
          strategy: {
            snapshot: () => ({
              pit: {
                service: { repairLeft: strategy.repairLeft ?? null },
                heldRepair: strategy.heldRepair ?? null,
              },
            }),
            openPit: () => strategy.openPit ?? null,
            lastPitStop: () => strategy.lastPitStop ?? null,
          },
        }),
      },
      race: { getSnapshot: () => ({ field: { 7: { onPitRoad } } }) },
    }) as unknown as SessionContext;

  it(`should class the stop under way by the most repair time it showed, and show the time left now ${TestTypes.ORCHESTRATION}`, async () => {
    answer({
      'FROM sessions': [{ session_key: '9001:2' }],
      "type LIKE '%:pit_entry'": [{ ts: at(199), type: 'hero:pit_entry' }],
    });
    // A minute in: under the 180 s threshold by duration and by the time left, over it by the most shown.
    context = liveContext(true, {
      repairLeft: 30,
      openPit: { enteredAt: at(199).getTime(), repairLeft: 240 },
    });
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.stops.at(-1)).to.deep.include({ exitedAt: null, kind: 'repair' });
    expect(actuals.stops.at(-1)!.repair).to.deep.include({ certainty: 'confirmed', leftS: 30 });
  });

  it(`should count the held repair time as the time left while the driver is out of the car ${TestTypes.ORCHESTRATION}`, async () => {
    answer({
      'FROM sessions': [{ session_key: '9001:2' }],
      "type LIKE '%:pit_entry'": [{ ts: at(199), type: 'hero:pit_entry' }],
    });
    // The game is not reporting (no repairLeft); the engine holds 95 s, counted down from its last reading.
    context = liveContext(true, {
      heldRepair: { leftS: 95, optLeftS: 18 },
      openPit: { enteredAt: at(199).getTime(), repairLeft: 240 },
    });
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.stops.at(-1)).to.deep.include({ exitedAt: null, kind: 'repair' });
    // The peak that classes the stop is still the game's own: the estimate does not touch it.
    expect(actuals.stops.at(-1)!.repair).to.deep.include({
      certainty: 'confirmed',
      leftS: 95,
      estimated: true,
    });
    expect(actuals.incidents.at(-1)?.expectedBackAt).to.equal(
      new Date(at(200).getTime() + 95_000).toISOString(),
    );
  });

  it(`should keep the stop just recorded until the database has it ${TestTypes.ORCHESTRATION}`, async () => {
    answer({ 'FROM sessions': [{ session_key: '9001:2' }] });
    context = liveContext(false, {
      lastPitStop: {
        sessionKey: '9001:2',
        lap: 40,
        enteredAt: at(196).getTime(),
        exitedAt: at(199).getTime(),
        durationS: 180,
        fuelBefore: null,
        fuelAfter: null,
        fuelAdded: null,
        serviced: true,
        repairLeftAtEntry: 240,
        optRepairLeftAtEntry: null,
      },
    });
    const actuals = await service.actualsFor(4, TOM);
    expect(actuals.stops.map((s) => [s.enteredAt, s.exitedAt, s.kind])).to.deep.equal([
      [at(196).toISOString(), at(199).toISOString(), 'repair'],
    ]);
  });

  it(`should refuse a stranger before reading anything ${TestTypes.ORCHESTRATION}`, async () => {
    get.rejects(Object.assign(new Error('No such schedule'), { code: 'not_found' }));
    const err = await service.actualsFor(4, 9).catch((e: unknown) => e);
    expect(err).to.be.instanceOf(Error);
    expect(query.called).to.equal(false);
  });

  describe('corrections (Docs/Specs/schedule-corrections.md)', () => {
    const STINTS = {
      'FROM sessions': [{ session_key: '9001:2' }],
      'SELECT s.stint_no': [
        { stint_no: 1, driver_id: '1001', started_at: at(0), ended_at: null, laps: 3 },
      ],
    };

    it(`should lay the Race session's corrections over what it recorded ${TestTypes.ORCHESTRATION}`, async () => {
      answer(STINTS);
      correctionsOf.resolves({
        rows: [
          {
            target: 'stint',
            targetKey: '1',
            field: 'driver',
            value: BEN,
            userId: TOM,
            at: at(10),
          },
        ],
        names: new Map([[TOM, 'Tom']]),
      });
      const actuals = await service.actualsFor(4, TOM);
      expect(correctionsOf.firstCall.args).to.deep.equal([4, '9001:2']);
      expect(actuals.periods[0]!.driver).to.deep.equal({ userId: BEN, name: 'Ben' });
      expect(actuals.periods[0]!.manual.driver).to.deep.equal({
        by: 'Tom',
        at: at(10).toISOString(),
      });
    });

    it(`should correct the Race session, push, and answer the actuals ${TestTypes.ORCHESTRATION}`, async () => {
      answer(STINTS);
      const c = { target: 'stint', key: '1', field: 'driver' } as const;
      const actuals = await service.correct(4, BEN, c, TOM);
      expect(correct.firstCall.args).to.deep.equal([4, BEN, '9001:2', c, TOM, {}]);
      expect(notifyActuals.calledOnceWith(4)).to.equal(true);
      expect(actuals.session).to.equal('9001:2');
    });

    it(`should refuse a correction before there is a Race session ${TestTypes.ORCHESTRATION}`, async () => {
      const err = await service
        .correct(4, BEN, { target: 'stint', key: '1', field: 'driver' }, TOM)
        .catch((e: unknown) => e);
      expect(err).to.include({ code: 'invalid' });
      expect(correct.called || notifyActuals.called).to.equal(false);
    });

    it(`should refuse a stranger before looking for the race ${TestTypes.ORCHESTRATION}`, async () => {
      get.rejects(Object.assign(new Error('No such schedule'), { code: 'not_found' }));
      const err = await service
        .correct(4, 9, { target: 'stint', key: '1', field: 'driver' }, TOM)
        .catch((e: unknown) => e);
      expect(err).to.include({ code: 'not_found' });
      expect(detail.called || correct.called).to.equal(false);
    });
  });
});
