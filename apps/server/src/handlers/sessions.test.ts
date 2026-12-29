import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import { createSessionsRouter, decodeCursor, encodeCursor } from './sessions.js';

const ROW = {
  id: 41n,
  sessionKey: '77:0',
  ts: new Date(1_797_098_400_000),
  type: 'competitor:status_change',
  sessionTime: 812.4,
  lap: 3,
  lapDistPct: 0.42,
  carIdx: 7,
  payload: { carIdx: 7, from: 'racing', to: 'stopped' },
};

const EVENT = {
  id: '41',
  ts: 1_797_098_400_000,
  type: 'competitor:status_change',
  sessionTime: 812.4,
  lap: 3,
  lapDistPct: 0.42,
  carIdx: 7,
  payload: { carIdx: 7, from: 'racing', to: 'stopped' },
};

describe('encodeCursor / decodeCursor', () => {
  it(`should round-trip a row's time and id ${TestTypes.UNIT}`, () => {
    expect(decodeCursor(encodeCursor(ROW))).to.deep.equal({ ts: ROW.ts, id: 41n });
  });

  it(`should reject a value that is not a cursor ${TestTypes.UNIT}`, () => {
    expect(decodeCursor('not-a-cursor')).to.equal(null);
  });
});

describe('createSessionsRouter', () => {
  let page: SinonStub;
  let carsFor: SinonStub;
  let app: Record<string, unknown>;

  beforeEach(() => {
    page = stub().resolves([ROW]);
    carsFor = stub().resolves([3]);
    const access = accessApp(carsFor);
    app = { ...access, dao: { ...access.dao, raceEvents: { page } } };
  });

  afterEach(() => {
    restore();
  });

  const router = (requireUser: RequestHandler = asUser(JANE)) =>
    createSessionsRouter({ requireUser }) as unknown as RequestHandler;

  const get = (query: Record<string, unknown> = {}, requireUser?: RequestHandler) =>
    callRouter(router(requireUser), app, 'GET', '/77%3A0/events', { query });

  it(`should answer the session's events with no next page when the page is not full ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get();

    expect(result).to.deep.equal({ status: 200, body: { events: [EVENT], next: null } });
  });

  it(`should ask for the session with the defaults ${TestTypes.ORCHESTRATION}`, async () => {
    await get();

    assert.calledOnceWithExactly(page, {
      sessionKey: '77:0',
      types: [],
      prefixes: [],
      carIdx: undefined,
      after: undefined,
      limit: 200,
    });
  });

  it(`should split type into exact types and prefixes ${TestTypes.ORCHESTRATION}`, async () => {
    await get({ type: 'competitor:status_change, hero:' });

    assert.calledWithMatch(page, { types: ['competitor:status_change'], prefixes: ['hero:'] });
  });

  it(`should pass the car and limit as numbers ${TestTypes.ORCHESTRATION}`, async () => {
    await get({ carIdx: '7', limit: '50' });

    assert.calledWithMatch(page, { carIdx: 7, limit: 50 });
  });

  it(`should resume after the cursor ${TestTypes.ORCHESTRATION}`, async () => {
    await get({ after: encodeCursor(ROW) });

    assert.calledWithMatch(page, { after: { ts: ROW.ts, id: 41n } });
  });

  it(`should give a next cursor when the page is full ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({ limit: '1' });

    expect(result.body).to.have.property('next', encodeCursor(ROW));
  });

  const bad: Array<[string, Record<string, unknown>]> = [
    ['a limit of 0', { limit: '0' }],
    ['a limit over 1000', { limit: '1001' }],
    ['a negative carIdx', { carIdx: '-1' }],
    ['a carIdx that is not a number', { carIdx: 'seven' }],
    ['a cursor that is not ours', { after: 'nope' }],
    ['a type with a LIKE wildcard', { type: 'hero:%' }],
  ];

  bad.forEach(([label, query]) => {
    it(`should answer 400 and not query for ${label} ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await get(query);

      expect(result.status).to.equal(400);
      assert.notCalled(page);
    });
  });

  it(`should answer 401 and not query when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({}, refuseUser);

    expect(result.status).to.equal(401);
    assert.notCalled(page);
  });

  it(`should answer 404 and read no events for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves(null);

    const result = await get();

    expect(result).to.deep.equal({
      status: 404,
      body: { message: 'Session not found', details: {} },
    });
    assert.notCalled(page);
  });
});

describe('GET /:key/laps', () => {
  const LAPS = {
    sessionKey: '77:0',
    carIdx: 3,
    stints: [
      { stintNo: 1, driverId: '900001', driverName: 'Jordan Hayes', startLap: 1, endLap: null },
    ],
    laps: [
      {
        lap: 1,
        lapTime: null,
        fuelUsed: null,
        validForPace: false,
        validForFuel: false,
        exclusions: ['out_lap', 'pit_road'],
        driverId: '900001',
      },
    ],
  };

  let forCar: SinonStub;
  let carsFor: SinonStub;
  let app: Record<string, unknown>;

  beforeEach(() => {
    forCar = stub().resolves(LAPS);
    // Bound to car 3 in every session.
    carsFor = stub().resolves([3]);
    const access = accessApp(carsFor);
    app = { ...access, dao: { ...access.dao, laps: { forCar } } };
  });

  afterEach(() => {
    restore();
  });

  const get = (query: Record<string, unknown>, requireUser: RequestHandler = asUser(JANE)) =>
    callRouter(
      createSessionsRouter({ requireUser }) as unknown as RequestHandler,
      app,
      'GET',
      '/77%3A0/laps',
      { query },
    );

  it(`should answer the car's laps and stints ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({ carIdx: '3' });

    expect(result).to.deep.equal({ status: 200, body: LAPS });
    assert.calledOnceWithExactly(forCar, '77:0', 3);
  });

  it(`should answer 404 for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves(null);

    const result = await get({ carIdx: '3' });

    expect(result).to.deep.equal({
      status: 404,
      body: { message: 'Session not found', details: {} },
    });
    assert.notCalled(forCar);
  });

  it(`should answer 404 for a car that is not the caller's, as for a hidden session ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({ carIdx: '5' });

    expect(result).to.deep.equal({
      status: 404,
      body: { message: 'Session not found', details: {} },
    });
    assert.notCalled(forCar);
  });

  it(`should let an admin read any car ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({ carIdx: '5' }, asUser(ADMIN));

    expect(result.status).to.equal(200);
    assert.calledOnceWithExactly(forCar, '77:0', 5);
  });

  for (const [label, query] of [
    ['no carIdx', {}],
    ['an empty carIdx', { carIdx: '' }],
    ['a negative carIdx', { carIdx: '-1' }],
    ['a fractional carIdx', { carIdx: '1.5' }],
    ['a carIdx that is not a number', { carIdx: 'twelve' }],
  ] as const) {
    it(`should answer 400 and not query for ${label} ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await get(query);

      expect(result.status).to.equal(400);
      assert.notCalled(forCar);
    });
  }

  it(`should answer 503 with its message when the database cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
    forCar.rejects(Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }));

    const result = await get({ carIdx: '3' });

    expect(result).to.deep.equal({
      status: 503,
      body: {
        message: 'The database is not reachable; try again',
        details: { code: 'unavailable' },
      },
    });
  });

  it(`should answer 401 and not query when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get({ carIdx: '3' }, refuseUser);

    expect(result.status).to.equal(401);
    assert.notCalled(forCar);
  });
});

describe('GET /:key/laps/earlier', () => {
  const laps = (sessionKey: string, carIdx: number, count = 1) => ({
    sessionKey,
    carIdx,
    stints: [],
    laps: Array.from({ length: count }, (_, i) => ({ lap: i + 1 })),
  });
  const car = (sessionNum: number, carIdx: number) => ({
    sessionKey: `77:${sessionNum}`,
    sessionNum,
    sessionType: 'Practice',
    carIdx,
  });

  let earlierCars: SinonStub;
  let forCar: SinonStub;
  let carsFor: SinonStub;

  beforeEach(() => {
    earlierCars = stub().resolves([car(1, 8), car(0, 3)]);
    forCar = stub().callsFake((key: string, carIdx: number) => Promise.resolve(laps(key, carIdx)));
    carsFor = stub().resolves([3]);
    carsFor.withArgs(JANE.id, '77:1').resolves([8]);
  });

  afterEach(() => {
    restore();
  });

  const get = () => {
    const access = accessApp(carsFor);
    return callRouter(
      createSessionsRouter({ requireUser: asUser(JANE) }) as unknown as RequestHandler,
      { ...access, dao: { ...access.dao, laps: { earlierCars, forCar } } },
      'GET',
      '/77%3A2/laps/earlier',
      { query: { carIdx: '3' } },
    );
  };
  const keys = (body: unknown) =>
    (body as { sessions: Array<{ sessionKey: string }> }).sessions.map((s) => s.sessionKey);

  it(`should answer the car's laps in each earlier session the caller has that car in ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await get();

    expect(keys(result.body)).to.deep.equal(['77:1', '77:0']);
    expect(result.body).to.have.property('pending', false);
  });

  it(`should leave out, unread, a session where the car is not the caller's ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.withArgs(JANE.id, '77:1').resolves([5]);

    const result = await get();

    expect(keys(result.body)).to.deep.equal(['77:0']);
    assert.calledOnceWithExactly(forCar, '77:0', 3);
  });

  it(`should leave out a session without laps ${TestTypes.ORCHESTRATION}`, async () => {
    forCar.withArgs('77:0', 3).resolves(laps('77:0', 3, 0));

    expect(keys((await get()).body)).to.deep.equal(['77:1']);
  });

  it(`should say to ask again while the car has no number stored ${TestTypes.ORCHESTRATION}`, async () => {
    earlierCars.resolves(null);

    expect((await get()).body).to.deep.equal({ sessions: [], pending: true });
  });
});

describe('createSessionsRouter team report and limits', () => {
  let saveLimits: SinonStub;
  let records: SinonStub;
  let app: Record<string, unknown>;

  beforeEach(() => {
    saveLimits = stub().resolves();
    records = stub().resolves({
      laps: [],
      stints: [],
      incidents: [],
      seen: new Map(),
      limits: null,
      startedAt: null,
      sessionType: 'Practice',
    });
    const access = accessApp(stub().resolves([3]));
    app = { ...access, dao: { ...access.dao, team: { records, saveLimits } } };
  });

  const call = (method: 'GET' | 'PUT', path: string, opts: object) =>
    callRouter(
      createSessionsRouter({ requireUser: asUser(JANE) }) as unknown as RequestHandler,
      app,
      method,
      path,
      opts,
    );
  const put = (body: object) => call('PUT', '/77%3A0/incident-limits', { body });
  const LIMITS = { carIdx: 3, firstAt: 17, everyN: 8, dqAt: null };

  it(`should answer the report for the caller's car ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await call('GET', '/77%3A0/team', { query: { carIdx: '3' } });

    expect(result.status).to.equal(200);
    expect(result.body).to.deep.include({ sessionKey: '77:0', carIdx: 3, race: false });
  });

  it(`should answer another team's car as missing ${TestTypes.ORCHESTRATION}`, async () => {
    const report = await call('GET', '/77%3A0/team', { query: { carIdx: '9' } });
    const limits = await put({ ...LIMITS, carIdx: 9 });

    expect([report.status, limits.status]).to.deep.equal([404, 404]);
    assert.notCalled(records);
    assert.notCalled(saveLimits);
  });

  it(`should answer 503 when the records cannot be read ${TestTypes.ORCHESTRATION}`, async () => {
    records.rejects(new Error('down'));

    expect((await call('GET', '/77%3A0/team', { query: { carIdx: '3' } })).status).to.equal(503);
  });

  it(`should save and clear the limits ${TestTypes.ORCHESTRATION}`, async () => {
    await put(LIMITS);
    await put({ ...LIMITS, firstAt: null });

    expect(saveLimits.args).to.deep.equal([
      ['77:0', { firstAt: 17, everyN: 8, dqAt: null }],
      ['77:0', null],
    ]);
  });

  it(`should refuse a disqualification at or below the first drive-through ${TestTypes.ORCHESTRATION}`, async () => {
    expect((await put({ ...LIMITS, dqAt: 17 })).status).to.equal(400);
    assert.notCalled(saveLimits);
  });
});
