import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { Pool } from 'pg';
import type { CarLapRecord, CarPitStopRecord } from '@iracing-engineer/types';
import {
  applyRetention,
  createPgWriter,
  multiInsert,
  unrolledPastRetention,
} from './pg-writer.utils.js';
import type {
  CarSample,
  IncidentRecord,
  RaceEventRecord,
  OccupancyRecord,
  PersistRecord,
  SessionCarRecord,
  UserSessionRecord,
  SessionEndRecord,
  SessionStartRecord,
  StintRecord,
  TelemetrySample,
} from '../types/persist-records.js';
import { TestTypes } from '../../test/helpers/test-types.js';

// Contract: pg@8.23.1 (`Pool.connect()` → `PoolClient` with `query(text, values)` and `release()`;
// `Pool.query(text, values)` → `QueryResult` with `rowCount: number | null`).

/** The writer's SQL is multi-line template text; compare it with whitespace collapsed. */
const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

const KEY = 'it-9001:0';
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

const sessionStart: SessionStartRecord = {
  kind: 'session_start',
  sessionKey: KEY,
  startedAt: T0,
  subSessionId: 9001,
  sessionId: 1,
  sessionNum: 0,
  trackName: 'Okayama',
  carName: 'MX-5',
  sessionType: 'Race',
};
const sessionEnd: SessionEndRecord = {
  kind: 'session_end',
  sessionKey: KEY,
  endedAt: T0 + 400_000,
};
const lap = (over: Partial<CarLapRecord> = {}): CarLapRecord => ({
  sessionKey: KEY,
  carIdx: 0,
  driverId: '841653',
  lap: 2,
  lapTime: 90.2,
  fuelStart: 26,
  fuelEnd: 24,
  fuelUsed: 2,
  validForFuel: true,
  validForPace: true,
  exclusions: [],
  completedAt: T0 + 180_000,
  ...over,
});
const pitStop = (over: Partial<CarPitStopRecord> = {}): CarPitStopRecord => ({
  sessionKey: KEY,
  carIdx: 0,
  driverId: '841653',
  lap: 3,
  enteredAt: T0 + 300_000,
  exitedAt: T0 + 330_000,
  durationS: 30,
  fuelBefore: 20,
  fuelAfter: 40,
  fuelAdded: 20,
  serviced: true,
  repairLeftAtEntry: 0,
  optRepairLeftAtEntry: 0,
  ...over,
});
const telemetrySample: TelemetrySample = {
  sessionKey: KEY,
  carIdx: 3,
  driverId: '841653',
  ts: T0 + 1_000,
  sessionTime: 1,
  lap: 1,
  lapDistPct: 0.1,
  speed: 50,
  gear: 4,
  rpm: 7000,
  throttle: 1,
  brake: 0,
  fuelLevel: 30,
  onPitRoad: false,
};
const userSession = (over: Partial<UserSessionRecord> = {}): UserSessionRecord => ({
  kind: 'user_session',
  sessionKey: KEY,
  userId: 7,
  source: 'client',
  carIdx: 3,
  ...over,
});

const sessionCar = (over: Partial<SessionCarRecord> = {}): SessionCarRecord => ({
  kind: 'session_car',
  sessionKey: KEY,
  carIdx: 7,
  carClassId: 4029,
  carClassName: 'GT3',
  carNumber: '7',
  teamName: 'Seven Racing',
  ...over,
});
const occupancy = (over: Partial<OccupancyRecord> = {}): OccupancyRecord => ({
  kind: 'occupancy',
  sessionKey: KEY,
  carIdx: 7,
  driverId: 'u7',
  driverName: 'Seven',
  startedAt: T0,
  endedAt: null,
  midStint: false,
  ...over,
});
const stint = (over: Partial<StintRecord> = {}): StintRecord => ({
  kind: 'stint',
  sessionKey: KEY,
  carIdx: 7,
  stintNo: 1,
  driverId: 'u7',
  startedAt: T0,
  endedAt: null,
  startLap: 0,
  endLap: null,
  laps: null,
  closedReason: null,
  ...over,
});
const raceEvent: RaceEventRecord = {
  kind: 'race_event',
  sessionKey: KEY,
  ts: T0 + 6_000,
  type: 'competitor:status_change',
  sessionTime: 812.4,
  lap: 3,
  lapDistPct: 0.42,
  carIdx: 7,
  payload: { carIdx: 7, from: 'racing', to: 'stopped' },
};

const incident: IncidentRecord = {
  kind: 'incident',
  sessionKey: KEY,
  carIdx: 7,
  driverId: 'u7',
  ts: T0 + 5_000,
  lap: 2,
  delta: 2,
  source: 'driver',
};
const carSample: CarSample = {
  sessionKey: KEY,
  carIdx: 7,
  driverId: 'u7',
  ts: T0,
  lap: 1,
  lapDistPct: 0.5,
  position: 4,
  classPosition: 2,
  gapToLeader: 12.5,
  onPitRoad: false,
  trackSurface: 3,
};

const SESSION_START_SQL = `INSERT INTO sessions (session_key, sub_session_id, session_id, session_num, track_name, car_name, session_type, started_at)
 VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0))
 ON CONFLICT (session_key) DO UPDATE SET
 sub_session_id = COALESCE(EXCLUDED.sub_session_id, sessions.sub_session_id),
 session_id = COALESCE(EXCLUDED.session_id, sessions.session_id),
 session_num = COALESCE(EXCLUDED.session_num, sessions.session_num),
 track_name = COALESCE(EXCLUDED.track_name, sessions.track_name),
 car_name = COALESCE(EXCLUDED.car_name, sessions.car_name),
 session_type = COALESCE(EXCLUDED.session_type, sessions.session_type),
 started_at = LEAST(sessions.started_at, EXCLUDED.started_at),
 ended_at = NULL`;
const LAPS_SQL = `INSERT INTO laps (session_key, car_idx, driver_id, lap, lap_time, fuel_start, fuel_end, fuel_used, valid_for_fuel, valid_for_pace, exclusions, completed_at)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
 ON CONFLICT (session_key, car_idx, lap) DO UPDATE SET
 driver_id = EXCLUDED.driver_id, lap_time = EXCLUDED.lap_time, fuel_start = EXCLUDED.fuel_start, fuel_end = EXCLUDED.fuel_end,
 fuel_used = EXCLUDED.fuel_used, valid_for_fuel = EXCLUDED.valid_for_fuel,
 valid_for_pace = EXCLUDED.valid_for_pace, exclusions = EXCLUDED.exclusions,
 completed_at = EXCLUDED.completed_at`;
const PIT_STOPS_SQL = `INSERT INTO pit_stops (session_key, car_idx, driver_id, lap, entered_at, exited_at, duration_s, fuel_before, fuel_after, fuel_added, serviced, repair_left_at_entry, opt_repair_left_at_entry)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
 ON CONFLICT (session_key, car_idx, entered_at) DO NOTHING`;
const TELEMETRY_SAMPLES_SQL = `INSERT INTO telemetry_samples (session_key, car_idx, driver_id, ts, session_time, lap, lap_dist_pct, speed, gear, rpm, throttle, brake, fuel_level, on_pit_road)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
 ON CONFLICT (session_key, car_idx, ts) DO NOTHING`;
const SESSION_CARS_SQL = `INSERT INTO session_cars (session_key, car_idx, car_class_id, car_class_name, car_number, team_name)
 VALUES ($1, $2, $3, $4, $5, $6)
 ON CONFLICT (session_key, car_idx) DO UPDATE SET
 car_class_id = EXCLUDED.car_class_id, car_class_name = EXCLUDED.car_class_name,
 car_number = EXCLUDED.car_number, team_name = EXCLUDED.team_name`;
const USER_SESSIONS_SQL = `INSERT INTO user_sessions (user_id, session_key, source, car_idx)
 VALUES ($1, $2, $3, $4)
 ON CONFLICT (user_id, session_key, source) DO NOTHING`;
const CAR_OCCUPANCY_SQL = `INSERT INTO car_occupancy (session_key, car_idx, driver_id, driver_name, started_at, ended_at, mid_stint)
 VALUES ($1, $2, $3, $4, $5, $6, $7)
 ON CONFLICT (session_key, car_idx, started_at) DO UPDATE SET
 driver_id = EXCLUDED.driver_id, driver_name = EXCLUDED.driver_name,
 ended_at = EXCLUDED.ended_at, mid_stint = EXCLUDED.mid_stint`;
const STINTS_SQL = `INSERT INTO stints (session_key, car_idx, stint_no, driver_id, started_at, ended_at, start_lap, end_lap, laps, closed_reason)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
 ON CONFLICT (session_key, car_idx, stint_no) DO UPDATE SET
 driver_id = EXCLUDED.driver_id, started_at = EXCLUDED.started_at,
 ended_at = EXCLUDED.ended_at, start_lap = EXCLUDED.start_lap,
 end_lap = EXCLUDED.end_lap, laps = EXCLUDED.laps,
 closed_reason = EXCLUDED.closed_reason`;
const CAR_INCIDENTS_SQL = `INSERT INTO car_incidents (session_key, car_idx, driver_id, ts, lap, delta, source)
 VALUES ($1, $2, $3, $4, $5, $6, $7)
 ON CONFLICT (session_key, car_idx, ts, source) DO NOTHING`;
const RACE_EVENTS_SQL = `INSERT INTO race_events (session_key, ts, type, session_time, lap, lap_dist_pct, car_idx, payload)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;
const CAR_SAMPLES_SQL = `INSERT INTO car_samples (session_key, car_idx, ts, driver_id, lap, lap_dist_pct, position, class_position, gap_to_leader, on_pit_road, track_surface)
 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
 ON CONFLICT (session_key, car_idx, ts) DO NOTHING`;
const SESSION_END_SQL =
  'UPDATE sessions SET ended_at = to_timestamp($2 / 1000.0) WHERE session_key = $1';
const PLANNED_END_SQL =
  'UPDATE sessions SET planned_end_at = COALESCE(planned_end_at, to_timestamp($2 / 1000.0)) WHERE session_key = $1';

describe('multiInsert', () => {
  it(`should number placeholders across rows ${TestTypes.UNIT}`, () => {
    const { text, values } = multiInsert(
      't',
      ['a', 'b'],
      [
        [1, 2],
        [3, 4],
      ],
      'ON CONFLICT DO NOTHING',
    );
    expect(text).to.equal('INSERT INTO t (a, b) VALUES ($1, $2), ($3, $4) ON CONFLICT DO NOTHING');
    expect(values).to.deep.equal([1, 2, 3, 4]);
  });

  it(`should build one tuple when given one row ${TestTypes.UNIT}`, () => {
    const { text } = multiInsert('t', ['a', 'b', 'c'], [[1, 2, 3]], 'ON CONFLICT DO NOTHING');

    expect(text).to.equal('INSERT INTO t (a, b, c) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING');
  });

  it(`should flatten the values row by row in column order ${TestTypes.UNIT}`, () => {
    const { values } = multiInsert(
      't',
      ['a', 'b'],
      [
        ['x', null],
        [true, 7],
        [0, 'y'],
      ],
    );

    expect(values).to.deep.equal(['x', null, true, 7, 0, 'y']);
  });

  it(`should continue numbering past nine placeholders ${TestTypes.UNIT}`, () => {
    const { text } = multiInsert(
      't',
      ['a', 'b', 'c', 'd', 'e'],
      [
        [1, 2, 3, 4, 5],
        [6, 7, 8, 9, 10],
      ],
    );

    expect(text).to.equal(
      'INSERT INTO t (a, b, c, d, e) VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $9, $10)',
    );
  });

  it(`should leave no trailing space when the suffix is omitted ${TestTypes.UNIT}`, () => {
    const { text } = multiInsert('t', ['a'], [[1]]);

    expect(text).to.equal('INSERT INTO t (a) VALUES ($1)');
  });

  it(`should keep a single-column row as a parenthesised tuple ${TestTypes.UNIT}`, () => {
    const { text, values } = multiInsert('t', ['a'], [[1], [2]], 'ON CONFLICT DO NOTHING');

    expect(text).to.equal('INSERT INTO t (a) VALUES ($1), ($2) ON CONFLICT DO NOTHING');
    expect(values).to.deep.equal([1, 2]);
  });
});

describe('createPgWriter', () => {
  let query: SinonStub;
  let release: SinonStub;
  let connect: SinonStub;
  let write: (batch: PersistRecord[]) => Promise<void>;

  /** The SQL of every query the client ran, whitespace collapsed. */
  const statements = () => query.getCalls().map((c) => squash(c.args[0] as string));
  /** The [text, values] of the query whose text starts with `prefix`. */
  const callFor = (prefix: string) => {
    const call = query.getCalls().find((c) => squash(c.args[0] as string).startsWith(prefix));
    if (!call)
      throw new Error(`no query starting with "${prefix}"; ran: ${statements().join(' | ')}`);
    return { text: squash(call.args[0] as string), values: call.args[1] as unknown[] };
  };

  beforeEach(() => {
    query = stub().resolves({ command: 'INSERT', rowCount: 1, rows: [], fields: [], oid: 0 });
    release = stub();
    connect = stub().resolves({ query, release });
    write = createPgWriter({ connect } as unknown as Pool);
  });

  afterEach(() => {
    restore();
  });

  describe('transaction', () => {
    it(`should run only BEGIN and COMMIT when the batch is empty ${TestTypes.EXTERNAL}`, async () => {
      await write([]);

      expect(statements()).to.deep.equal(['BEGIN', 'COMMIT']);
    });

    it(`should run the writes between BEGIN and COMMIT ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'sample', sample: telemetrySample }]);

      expect(statements()[0]).to.equal('BEGIN');
      expect(statements()[2]).to.equal('COMMIT');
      expect(query.callCount).to.equal(3);
    });

    it(`should release the client after a successful batch ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionStart]);

      assert.calledOnce(release);
    });

    it(`should roll back and rethrow when a write fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = Object.assign(new Error('relation "laps" does not exist'), { code: '42P01' });
      query.callsFake(async (text: string) => {
        if (squash(text).startsWith('INSERT INTO laps')) throw failure;
        return { rowCount: 1, rows: [] };
      });

      let thrown: unknown = null;
      await write([sessionStart, { kind: 'lap', record: lap() }]).catch(
        (err: unknown) => (thrown = err),
      );

      expect(thrown).to.equal(failure);
      expect(statements()).to.deep.equal([
        'BEGIN',
        squash(SESSION_START_SQL),
        squash(LAPS_SQL),
        'ROLLBACK',
      ]);
    });

    it(`should release the client when a write fails ${TestTypes.EXTERNAL}`, async () => {
      query.callsFake(async (text: string) => {
        if (text.startsWith('INSERT')) throw new Error('connection terminated unexpectedly');
        return { rowCount: 0, rows: [] };
      });

      await write([{ kind: 'sample', sample: telemetrySample }]).catch(() => {});

      assert.calledOnce(release);
    });

    it(`should rethrow the write error when ROLLBACK also fails ${TestTypes.EXTERNAL}`, async () => {
      const failure = Object.assign(new Error('duplicate key'), { code: '23505' });
      query.callsFake(async (text: string) => {
        if (text.startsWith('INSERT')) throw failure;
        if (text === 'ROLLBACK') throw new Error('connection terminated');
        return { rowCount: 0, rows: [] };
      });

      let thrown: unknown = null;
      await write([{ kind: 'sample', sample: telemetrySample }]).catch(
        (err: unknown) => (thrown = err),
      );

      expect(thrown).to.equal(failure);
      assert.calledOnce(release);
    });

    it(`should rethrow when COMMIT fails, after rolling back ${TestTypes.EXTERNAL}`, async () => {
      const failure = Object.assign(new Error('could not serialize access'), { code: '40001' });
      query.callsFake(async (text: string) => {
        if (text === 'COMMIT') throw failure;
        return { rowCount: 0, rows: [] };
      });

      let thrown: unknown = null;
      await write([sessionEnd]).catch((err: unknown) => (thrown = err));

      expect(thrown).to.equal(failure);
      expect(statements().at(-1)).to.equal('ROLLBACK');
    });

    it(`should propagate a connection failure without running a query ${TestTypes.EXTERNAL}`, async () => {
      const failure = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
        code: 'ECONNREFUSED',
      });
      connect.rejects(failure);

      let thrown: unknown = null;
      await write([sessionStart]).catch((err: unknown) => (thrown = err));

      expect(thrown).to.equal(failure);
      assert.notCalled(query);
    });
  });

  describe('table order', () => {
    it(`should write session starts first and session ends last, in the hub's table order ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'car_sample', sample: carSample },
        sessionEnd,
        raceEvent,
        incident,
        stint(),
        occupancy(),
        sessionCar(),
        userSession(),
        { kind: 'sample', sample: telemetrySample },
        { kind: 'pit_stop', record: pitStop() },
        { kind: 'lap', record: lap() },
        sessionStart,
      ]);

      expect(statements()).to.deep.equal([
        'BEGIN',
        squash(SESSION_START_SQL),
        squash(LAPS_SQL),
        squash(PIT_STOPS_SQL),
        squash(TELEMETRY_SAMPLES_SQL),
        squash(SESSION_CARS_SQL),
        squash(USER_SESSIONS_SQL),
        squash(CAR_OCCUPANCY_SQL),
        squash(STINTS_SQL),
        squash(CAR_INCIDENTS_SQL),
        squash(RACE_EVENTS_SQL),
        squash(CAR_SAMPLES_SQL),
        SESSION_END_SQL,
        'COMMIT',
      ]);
    });

    it(`should run one statement per session start ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionStart, { ...sessionStart, sessionKey: 'other:0' }]);

      expect(statements()).to.deep.equal([
        'BEGIN',
        squash(SESSION_START_SQL),
        squash(SESSION_START_SQL),
        'COMMIT',
      ]);
    });

    it(`should run one statement per session end ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionEnd, { ...sessionEnd, sessionKey: 'other:0' }]);

      expect(statements()).to.deep.equal(['BEGIN', SESSION_END_SQL, SESSION_END_SQL, 'COMMIT']);
    });

    it(`should write several rows of one kind in one statement ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'sample', sample: telemetrySample },
        { kind: 'sample', sample: { ...telemetrySample, ts: T0 + 2_000 } },
      ]);

      expect(query.callCount).to.equal(3);
      expect(callFor('INSERT INTO telemetry_samples').values).to.have.length(28);
    });
  });

  describe('per record kind', () => {
    it(`should upsert a session start with the start time in milliseconds ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionStart]);

      const { text, values } = callFor('INSERT INTO sessions');
      expect(text).to.equal(squash(SESSION_START_SQL));
      expect(values).to.deep.equal([KEY, 9001, 1, 0, 'Okayama', 'MX-5', 'Race', T0]);
    });

    it(`should upsert a lap with its completion time as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'lap', record: lap({ exclusions: ['partial'] }) }]);

      const { text, values } = callFor('INSERT INTO laps');
      expect(text).to.equal(squash(LAPS_SQL));
      expect(values).to.deep.equal([
        KEY,
        0,
        '841653',
        2,
        90.2,
        26,
        24,
        2,
        true,
        true,
        ['partial'],
        new Date(T0 + 180_000),
      ]);
    });

    it(`should insert a pit stop with its entry and exit times as Dates ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'pit_stop', record: pitStop() }]);

      const { text, values } = callFor('INSERT INTO pit_stops');
      expect(text).to.equal(squash(PIT_STOPS_SQL));
      expect(values).to.deep.equal([
        KEY,
        0,
        '841653',
        3,
        new Date(T0 + 300_000),
        new Date(T0 + 330_000),
        30,
        20,
        40,
        20,
        true,
        0,
        0,
      ]);
    });

    it(`should keep null rich fields on another car's pit stop ${TestTypes.EXTERNAL}`, async () => {
      await write([
        {
          kind: 'pit_stop',
          record: pitStop({
            carIdx: 8,
            driverId: null,
            fuelBefore: null,
            fuelAfter: null,
            fuelAdded: null,
            serviced: null,
            repairLeftAtEntry: null,
            optRepairLeftAtEntry: null,
          }),
        },
      ]);

      expect(callFor('INSERT INTO pit_stops').values).to.deep.equal([
        KEY,
        8,
        null,
        3,
        new Date(T0 + 300_000),
        new Date(T0 + 330_000),
        30,
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
    });

    it(`should insert a car's sample under its car, with its timestamp as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'sample', sample: telemetrySample }]);

      const { text, values } = callFor('INSERT INTO telemetry_samples');
      expect(text).to.equal(squash(TELEMETRY_SAMPLES_SQL));
      expect(values).to.deep.equal([
        KEY,
        3,
        '841653',
        new Date(T0 + 1_000),
        1,
        1,
        0.1,
        50,
        4,
        7000,
        1,
        0,
        30,
        false,
      ]);
    });

    it(`should upsert a session car ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionCar()]);

      const { text, values } = callFor('INSERT INTO session_cars');
      expect(text).to.equal(squash(SESSION_CARS_SQL));
      expect(values).to.deep.equal([KEY, 7, 4029, 'GT3', '7', 'Seven Racing']);
    });

    it(`should bind a user to a session once ${TestTypes.EXTERNAL}`, async () => {
      await write([userSession(), userSession()]);

      const { text, values } = callFor('INSERT INTO user_sessions');
      expect(text).to.equal(squash(USER_SESSIONS_SQL));
      expect(values).to.deep.equal([7, KEY, 'client', 3]);
    });

    it(`should keep a binding made both ways as two rows ${TestTypes.EXTERNAL}`, async () => {
      await write([userSession(), userSession({ source: 'iracing_id' })]);

      expect(callFor('INSERT INTO user_sessions').values).to.deep.equal([
        7,
        KEY,
        'client',
        3,
        7,
        KEY,
        'iracing_id',
        3,
      ]);
    });

    it(`should upsert an open occupancy with a null end ${TestTypes.EXTERNAL}`, async () => {
      await write([occupancy()]);

      const { text, values } = callFor('INSERT INTO car_occupancy');
      expect(text).to.equal(squash(CAR_OCCUPANCY_SQL));
      expect(values).to.deep.equal([KEY, 7, 'u7', 'Seven', new Date(T0), null, false]);
    });

    it(`should upsert a closed occupancy with its end as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([occupancy({ endedAt: T0 + 60_000, midStint: true })]);

      expect(callFor('INSERT INTO car_occupancy').values).to.deep.equal([
        KEY,
        7,
        'u7',
        'Seven',
        new Date(T0),
        new Date(T0 + 60_000),
        true,
      ]);
    });

    it(`should upsert an open stint with a null end ${TestTypes.EXTERNAL}`, async () => {
      await write([stint()]);

      const { text, values } = callFor('INSERT INTO stints');
      expect(text).to.equal(squash(STINTS_SQL));
      expect(values).to.deep.equal([KEY, 7, 1, 'u7', new Date(T0), null, 0, null, null, null]);
    });

    it(`should upsert a closed stint with its end as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([
        stint({ endedAt: T0 + 60_000, endLap: 12, laps: 12, closedReason: 'pit_entry' }),
      ]);

      expect(callFor('INSERT INTO stints').values).to.deep.equal([
        KEY,
        7,
        1,
        'u7',
        new Date(T0),
        new Date(T0 + 60_000),
        0,
        12,
        12,
        'pit_entry',
      ]);
    });

    it(`should insert an incident with its timestamp as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([incident]);

      const { text, values } = callFor('INSERT INTO car_incidents');
      expect(text).to.equal(squash(CAR_INCIDENTS_SQL));
      expect(values).to.deep.equal([KEY, 7, 'u7', new Date(T0 + 5_000), 2, 2, 'driver']);
    });

    it(`should insert a race event with its timestamp as a Date and its payload as JSON ${TestTypes.EXTERNAL}`, async () => {
      await write([raceEvent]);

      const { text, values } = callFor('INSERT INTO race_events');
      expect(text).to.equal(squash(RACE_EVENTS_SQL));
      expect(values).to.deep.equal([
        KEY,
        new Date(T0 + 6_000),
        'competitor:status_change',
        812.4,
        3,
        0.42,
        7,
        '{"carIdx":7,"from":"racing","to":"stopped"}',
      ]);
    });

    it(`should insert a session-wide race event with no car ${TestTypes.EXTERNAL}`, async () => {
      await write([{ ...raceEvent, type: 'session:flag_yellow', carIdx: null, payload: {} }]);

      expect(callFor('INSERT INTO race_events').values[6]).to.equal(null);
    });

    it(`should insert a car sample with its timestamp as a Date ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'car_sample', sample: carSample }]);

      const { text, values } = callFor('INSERT INTO car_samples');
      expect(text).to.equal(squash(CAR_SAMPLES_SQL));
      expect(values).to.deep.equal([KEY, 7, new Date(T0), 'u7', 1, 0.5, 4, 2, 12.5, false, 3]);
    });

    it(`should close a session with the end time in milliseconds ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionEnd]);

      const { text, values } = callFor('UPDATE sessions');
      expect(text).to.equal(SESSION_END_SQL);
      expect(values).to.deep.equal([KEY, T0 + 400_000]);
    });

    it(`should set a session's planned end only where none is set ${TestTypes.EXTERNAL}`, async () => {
      await write([{ kind: 'session_planned_end', sessionKey: KEY, plannedEndAt: T0 + 3_600_000 }]);

      const { text, values } = callFor('UPDATE sessions SET planned_end_at');
      expect(text).to.equal(PLANNED_END_SQL);
      expect(values).to.deep.equal([KEY, T0 + 3_600_000]);
    });
  });

  describe('in-batch dedupe', () => {
    it(`should keep the last lap per session, car and lap, in first-seen position ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'lap', record: lap({ carIdx: 7, lap: 1, driverId: 'u7' }) },
        { kind: 'lap', record: lap({ carIdx: 8, lap: 1, driverId: null }) },
        { kind: 'lap', record: lap({ carIdx: 7, lap: 1, driverId: 'u7b' }) },
      ]);

      const { values } = callFor('INSERT INTO laps');
      expect(values).to.have.length(24);
      expect([values[1], values[2], values[13], values[14]]).to.deep.equal([7, 'u7b', 8, null]);
    });

    it(`should keep the same lap number for two cars as two rows ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'lap', record: lap({ carIdx: 7, lap: 1 }) },
        { kind: 'lap', record: lap({ carIdx: 8, lap: 1 }) },
      ]);

      expect(callFor('INSERT INTO laps').values).to.have.length(24);
    });

    it(`should keep the last pit stop per session, car and entry time ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'pit_stop', record: pitStop({ durationS: 30 }) },
        { kind: 'pit_stop', record: pitStop({ durationS: 31 }) },
      ]);

      const { values } = callFor('INSERT INTO pit_stops');
      expect(values).to.have.length(13);
      expect(values[6]).to.equal(31);
    });

    it(`should keep the last session car per session and car ${TestTypes.EXTERNAL}`, async () => {
      await write([sessionCar({ teamName: 'Old' }), sessionCar({ teamName: 'New' })]);

      expect(callFor('INSERT INTO session_cars').values).to.deep.equal([
        KEY,
        7,
        4029,
        'GT3',
        '7',
        'New',
      ]);
    });

    it(`should keep the last occupancy per session, car and start ${TestTypes.EXTERNAL}`, async () => {
      await write([occupancy(), occupancy({ endedAt: T0 + 60_000, midStint: true })]);

      expect(callFor('INSERT INTO car_occupancy').values).to.deep.equal([
        KEY,
        7,
        'u7',
        'Seven',
        new Date(T0),
        new Date(T0 + 60_000),
        true,
      ]);
    });

    it(`should collapse a stint's open and close in one batch to the close ${TestTypes.EXTERNAL}`, async () => {
      await write([
        stint(),
        stint({ endedAt: T0 + 60_000, endLap: 12, laps: 12, closedReason: 'pit_entry' }),
      ]);

      const { values } = callFor('INSERT INTO stints');
      expect(values).to.have.length(10);
      expect(values[9]).to.equal('pit_entry');
    });

    it(`should not dedupe incidents, which are inserted with DO NOTHING ${TestTypes.EXTERNAL}`, async () => {
      await write([incident, incident]);

      expect(callFor('INSERT INTO car_incidents').values).to.have.length(14);
    });

    it(`should not dedupe player samples, which are inserted with DO NOTHING ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'sample', sample: telemetrySample },
        { kind: 'sample', sample: telemetrySample },
      ]);

      expect(callFor('INSERT INTO telemetry_samples').values).to.have.length(28);
    });

    it(`should not dedupe car samples, which are inserted with DO NOTHING ${TestTypes.EXTERNAL}`, async () => {
      await write([
        { kind: 'car_sample', sample: carSample },
        { kind: 'car_sample', sample: carSample },
      ]);

      expect(callFor('INSERT INTO car_samples').values).to.have.length(22);
    });
  });
});

describe('applyRetention', () => {
  let query: SinonStub;
  let pool: Pool;

  beforeEach(() => {
    query = stub();
    pool = { query } as unknown as Pool;
  });

  afterEach(() => {
    restore();
  });

  it(`should delete player samples, then car samples, older than the given days of rolled-up sessions and of none ${TestTypes.EXTERNAL}`, async () => {
    query.resolves({ command: 'DELETE', rowCount: 0, rows: [], fields: [], oid: 0 });

    await applyRetention(pool, 30);

    const guard =
      'AND (session_key IN (SELECT session_key FROM sessions WHERE samples_rolled_up_at IS NOT NULL) ' +
      'OR session_key NOT IN (SELECT session_key FROM sessions))';
    expect(query.getCalls().map((c) => [squash(c.args[0]), c.args[1]])).to.deep.equal([
      [`DELETE FROM telemetry_samples WHERE ts < now() - make_interval(days => $1) ${guard}`, [30]],
      [`DELETE FROM car_samples WHERE ts < now() - make_interval(days => $1) ${guard}`, [30]],
    ]);
  });

  it(`should return the rows deleted from both tables ${TestTypes.EXTERNAL}`, async () => {
    query.onFirstCall().resolves({ command: 'DELETE', rowCount: 3, rows: [], fields: [], oid: 0 });
    query.onSecondCall().resolves({ command: 'DELETE', rowCount: 4, rows: [], fields: [], oid: 0 });

    expect(await applyRetention(pool, 30)).to.equal(7);
  });

  it(`should count a null rowCount as zero ${TestTypes.EXTERNAL}`, async () => {
    query
      .onFirstCall()
      .resolves({ command: 'DELETE', rowCount: null, rows: [], fields: [], oid: 0 });
    query.onSecondCall().resolves({ command: 'DELETE', rowCount: 2, rows: [], fields: [], oid: 0 });

    expect(await applyRetention(pool, 30)).to.equal(2);
  });

  it(`should reject without deleting car samples when the first delete fails ${TestTypes.EXTERNAL}`, async () => {
    const failure = Object.assign(new Error('canceling statement due to statement timeout'), {
      code: '57014',
    });
    query.rejects(failure);

    let thrown: unknown = null;
    await applyRetention(pool, 30).catch((err: unknown) => (thrown = err));

    expect(thrown).to.equal(failure);
    assert.calledOnce(query);
  });
});

describe('unrolledPastRetention', () => {
  it(`should name the sessions holding samples past the window that have not rolled up ${TestTypes.EXTERNAL}`, async () => {
    const query = stub().resolves({ rows: [{ session_key: '601:0' }, { session_key: '602:0' }] });

    const keys = await unrolledPastRetention({ query } as unknown as Pool, 30);

    expect(keys).to.deep.equal(['601:0', '602:0']);
    expect(squash(query.firstCall.args[0])).to.match(/WHERE s\.samples_rolled_up_at IS NULL/);
    expect(query.firstCall.args[1]).to.deep.equal([30]);
  });
});
