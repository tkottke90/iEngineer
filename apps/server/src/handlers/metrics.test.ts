import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, type RouterResult } from '../../test/helpers/router-harness.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import { MetricError, type MetricRow } from '../types/metrics.js';
import { createMetricsRouter } from './metrics.js';

const ROW = { id: 5, name: 'Stint pace', definition: { shape: 'value' } } as unknown as MetricRow;

let carsFor: SinonStub;
/** The caller's live session, from the membership. */
let liveViewOf: SinonStub;

/** Runs a request through the router with `metrics` as the service and Jane's bindings from `carsFor`. */
const call = (
  router: RequestHandler,
  metrics: Record<string, SinonStub>,
  method: string,
  url: string,
  init: { query?: Record<string, string>; body?: unknown } = {},
): Promise<RouterResult> =>
  callRouter(
    router,
    { metrics, ...accessApp(carsFor), sessionMembership: { liveViewOf } },
    method,
    url,
    init,
  );

const pass = asUser(JANE);

describe('createMetricsRouter', () => {
  let metrics: Record<string, SinonStub>;
  let router: RequestHandler;

  beforeEach(() => {
    liveViewOf = stub().resolves({ sessionKey: '77:0', carIdx: 3 });
    carsFor = stub().resolves([3]);
    metrics = {
      list: stub().resolves([ROW]),
      get: stub().resolves(ROW),
      create: stub().resolves(ROW),
      update: stub().resolves(ROW),
      delete: stub().resolves(),
      clone: stub().resolves(ROW),
      sessions: stub().resolves([]),
      targets: stub().resolves({ cars: [], drivers: [] }),
      evaluate: stub().resolves({ value: 91.5, samples: 3, partial: false, status: 'ok' }),
      drivingTime: stub().resolves([
        { driverId: 'a', driverName: 'A', seconds: 600, stints: 1, laps: 5 },
      ]),
    };
    router = createMetricsRouter({ requireUser: pass }) as unknown as RequestHandler;
  });

  afterEach(() => {
    restore();
  });

  describe('auth', () => {
    it(`should answer 401 and leave the service alone when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const refuse: RequestHandler = (_req, res) =>
        void res.status(401).json({ message: 'Sign in required' });
      const guarded = createMetricsRouter({ requireUser: refuse }) as unknown as RequestHandler;

      const result = await call(guarded, metrics, 'GET', '/');

      expect(result).to.deep.equal({ status: 401, body: { message: 'Sign in required' } });
      assert.notCalled(metrics.list);
    });
  });

  describe('GET /', () => {
    it(`should list the built-ins and the caller's metrics ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await call(router, metrics, 'GET', '/')).to.deep.equal({
        status: 200,
        body: { metrics: [ROW] },
      });
      assert.calledOnceWithExactly(metrics.list, 7);
    });
  });

  describe('GET /sessions', () => {
    it(`should list sessions with the live key, 30 by default ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/sessions');

      expect(result).to.deep.equal({ status: 200, body: { live: '77:0', sessions: [] } });
      assert.calledOnceWithExactly(metrics.sessions, 30, { userId: 7 });
    });

    it(`should give no live key to a caller not bound to the live session ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      liveViewOf.resolves(null);

      const result = await call(router, metrics, 'GET', '/sessions');

      expect(result.body).to.deep.equal({ live: null, sessions: [] });
    });

    it(`should list every session for an admin ${TestTypes.ORCHESTRATION}`, async () => {
      const admin = createMetricsRouter({
        requireUser: asUser(ADMIN),
      }) as unknown as RequestHandler;

      await call(admin, metrics, 'GET', '/sessions');

      assert.calledOnceWithExactly(metrics.sessions, 30, 'all');
      assert.notCalled(carsFor);
    });

    it(`should pass a numeric limit through ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/sessions', { query: { limit: '5' } });

      assert.calledOnceWithExactly(metrics.sessions, 5, { userId: 7 });
    });

    it(`should not read "sessions" as a metric id ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/sessions');

      assert.notCalled(metrics.get);
    });
  });

  describe('GET /sessions/:key/targets', () => {
    it(`should list the session's cars and drivers ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/targets');

      expect(result.body).to.deep.equal({ cars: [], drivers: [], yourCar: 3 });
      assert.calledOnceWithExactly(metrics.targets, '77:0');
      assert.calledWithExactly(carsFor, 7, '77:0');
    });

    it(`should give the caller's live car as theirs when no binding is written yet ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      liveViewOf.resolves({ sessionKey: '77:0', carIdx: 5 });

      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/targets');

      expect(result.body).to.deep.include({ yourCar: 5 });
    });

    it(`should give no car of the caller's to an admin with none there ${TestTypes.ORCHESTRATION}`, async () => {
      const admin = createMetricsRouter({
        requireUser: asUser(ADMIN),
      }) as unknown as RequestHandler;
      carsFor.resolves(null);
      liveViewOf.resolves(null);

      const result = await call(admin, metrics, 'GET', '/sessions/77%3A0/targets');

      expect(result.body).to.deep.include({ yourCar: null });
    });

    it(`should answer 404 for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      liveViewOf.resolves(null);

      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/targets');

      expect(result).to.deep.equal({
        status: 404,
        body: { message: 'Session not found', details: {} },
      });
      assert.notCalled(metrics.targets);
    });
  });

  describe('GET /sessions/:key/cars/:carIdx/drivers', () => {
    it(`should answer each driver's time in the car ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/cars/5/drivers');

      expect(result).to.deep.equal({
        status: 200,
        body: {
          sessionKey: '77:0',
          carIdx: 5,
          drivers: [{ driverId: 'a', driverName: 'A', seconds: 600, stints: 1, laps: 5 }],
        },
      });
      assert.calledOnceWithExactly(metrics.drivingTime, '77:0', 5);
    });

    it(`should answer 404 for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      liveViewOf.resolves(null);

      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/cars/5/drivers');

      expect(result.status).to.equal(404);
      assert.notCalled(metrics.drivingTime);
    });

    for (const carIdx of ['-1', 'x', '1.5']) {
      it(`should answer 400 for car ${carIdx} ${TestTypes.ORCHESTRATION}`, async () => {
        const result = await call(
          router,
          metrics,
          'GET',
          `/sessions/77%3A0/cars/${carIdx}/drivers`,
        );

        expect(result.status).to.equal(400);
        expect(result.body).to.have.property('message', 'car must be an integer');
        assert.notCalled(metrics.drivingTime);
      });
    }

    it(`should answer 401 and leave the service alone when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const refuse: RequestHandler = (_req, res) =>
        void res.status(401).json({ message: 'Sign in required' });
      const guarded = createMetricsRouter({ requireUser: refuse }) as unknown as RequestHandler;

      const result = await call(guarded, metrics, 'GET', '/sessions/77%3A0/cars/5/drivers');

      expect(result.status).to.equal(401);
      assert.notCalled(metrics.drivingTime);
    });
  });

  describe('GET /:id/evaluate', () => {
    it(`should evaluate for the live session when none is given ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/5/evaluate');

      expect(result.body).to.deep.equal({
        metricId: 5,
        sessionKey: '77:0',
        target: {},
        value: 91.5,
        samples: 3,
        partial: false,
        status: 'ok',
      });
    });

    it(`should pass the session and the car and driver target ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/5/evaluate', {
        query: { session: '42:1', car: '3', driver: '841653' },
      });

      assert.calledOnceWithExactly(
        metrics.evaluate,
        ROW,
        '42:1',
        { carIdx: 3, driverId: '841653' },
        [3],
      );
    });

    it(`should evaluate over every car for an admin ${TestTypes.ORCHESTRATION}`, async () => {
      const admin = createMetricsRouter({
        requireUser: asUser(ADMIN),
      }) as unknown as RequestHandler;

      await call(admin, metrics, 'GET', '/5/evaluate', { query: { session: '42:1' } });

      assert.calledOnceWithExactly(metrics.evaluate, ROW, '42:1', {}, 'all');
    });

    it(`should answer 404 for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);

      const result = await call(router, metrics, 'GET', '/5/evaluate', {
        query: { session: '42:1' },
      });

      expect(result.status).to.equal(404);
      assert.notCalled(metrics.evaluate);
    });

    it(`should default to the caller's newest session when they are not bound to the live one ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.callsFake(async (_user: number, key: string) => (key === '12:0' ? [3] : null));
      liveViewOf.resolves(null);
      metrics.sessions.resolves([{ sessionKey: '12:0' }]);

      const result = await call(router, metrics, 'GET', '/5/evaluate');

      expect((result.body as { sessionKey: string }).sessionKey).to.equal('12:0');
      assert.calledWithExactly(metrics.sessions, 1, { userId: 7 });
    });

    it(`should answer 400 when there is no session and none is live ${TestTypes.ORCHESTRATION}`, async () => {
      liveViewOf.resolves(null);
      metrics.sessions.resolves([]);

      const result = await call(router, metrics, 'GET', '/5/evaluate');

      expect(result).to.deep.equal({
        status: 400,
        body: { message: 'no session: pass ?session=', details: { code: 'invalid', errors: {} } },
      });
    });

    it(`should read the metric among the built-ins and the caller's ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/5/evaluate', { query: { session: '42:1' } });

      assert.calledOnceWithExactly(metrics.get, 7, 5);
    });

    it(`should evaluate for the caller's bound car with target=mine ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/5/evaluate', {
        query: { session: '42:1', target: 'mine' },
      });

      assert.calledOnceWithExactly(metrics.evaluate, ROW, '42:1', { carIdx: 3 }, [3]);
    });

    it(`should evaluate for the caller's live car with target=mine when no binding is written yet ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.resolves(null);
      liveViewOf.resolves({ sessionKey: '77:0', carIdx: 5 });

      await call(router, metrics, 'GET', '/5/evaluate', {
        query: { session: '77:0', target: 'mine' },
      });

      assert.calledOnceWithMatch(metrics.evaluate, ROW, '77:0', { carIdx: 5 });
    });

    it(`should answer no data with target=mine when the caller has no car there ${TestTypes.ORCHESTRATION}`, async () => {
      const admin = createMetricsRouter({
        requireUser: asUser(ADMIN),
      }) as unknown as RequestHandler;
      carsFor.resolves(null);
      liveViewOf.resolves(null);

      const result = await call(admin, metrics, 'GET', '/5/evaluate', {
        query: { session: '42:1', target: 'mine' },
      });

      expect(result.body).to.deep.equal({
        metricId: 5,
        sessionKey: '42:1',
        target: {},
        value: null,
        samples: 0,
        partial: false,
        status: 'no_data',
      });
      assert.notCalled(metrics.evaluate);
    });

    it(`should answer 400 when the car is not an integer ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/5/evaluate', { query: { car: 'x' } });

      expect(result.status).to.equal(400);
      expect(result.body).to.have.property('message', 'car must be an integer');
    });
  });

  describe('GET /:id', () => {
    it(`should answer a metric the caller may read ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await call(router, metrics, 'GET', '/5')).to.deep.equal({ status: 200, body: ROW });
      assert.calledOnceWithExactly(metrics.get, 7, 5);
    });

    it(`should answer 404 for another user's metric ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.get.rejects(new MetricError('not_found', 'no metric 5'));

      expect((await call(router, metrics, 'GET', '/5')).status).to.equal(404);
    });
  });

  describe('POST /', () => {
    it(`should create the metric and answer 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const body = { name: 'Stint pace', definition: {}, slug: 'stint_pace' };

      const result = await call(router, metrics, 'POST', '/', { body });

      expect(result).to.deep.equal({ status: 201, body: ROW });
      assert.calledOnceWithExactly(metrics.create, 7, {
        name: 'Stint pace',
        description: undefined,
        definition: {},
        slug: 'stint_pace',
      });
    });

    it(`should answer 400 when the body is not a JSON object ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'POST', '/', { body: ['not', 'an', 'object'] });

      expect(result.status).to.equal(400);
      expect(result.body).to.have.property('message', 'body must be a JSON object');
    });
  });

  describe('PUT /:id', () => {
    it(`should update the metric by id ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'PUT', '/5', {
        body: { name: 'Renamed', definition: {} },
      });

      expect(result.status).to.equal(200);
      assert.calledOnceWithMatch(metrics.update, 7, 5, { name: 'Renamed' });
    });

    it(`should answer 400 for an id that is not a positive integer ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'PUT', '/0', { body: {} });

      expect(result.status).to.equal(400);
      expect(result.body).to.have.property('message', 'bad metric id');
    });
  });

  describe('DELETE /:id', () => {
    it(`should delete the metric and answer 204 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'DELETE', '/5');

      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(metrics.delete, 7, 5);
    });
  });

  describe('POST /:id/clone', () => {
    it(`should clone the metric and answer 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'POST', '/5/clone');

      expect(result).to.deep.equal({ status: 201, body: ROW });
      assert.calledOnceWithExactly(metrics.clone, 7, 5);
    });
  });

  describe('errors from the service', () => {
    it(`should answer a service MetricError with its status and details ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.delete.rejects(new MetricError('builtin', 'built-in metrics cannot be deleted'));

      const result = await call(router, metrics, 'DELETE', '/5');

      expect(result).to.deep.equal({
        status: 403,
        body: {
          message: 'built-in metrics cannot be deleted',
          details: { code: 'builtin', errors: {} },
        },
      });
    });

    it(`should answer the limit as 409 ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.create.rejects(new MetricError('limit', 'you have 25 metrics'));

      const result = await call(router, metrics, 'POST', '/', {
        body: { name: 'X', definition: {} },
      });

      expect(result).to.deep.equal({
        status: 409,
        body: { message: 'you have 25 metrics', details: { code: 'limit', errors: {} } },
      });
    });

    it(`should show the message of an unavailable database ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.list.rejects(new MetricError('unavailable', 'the database is not reachable'));

      const result = await call(router, metrics, 'GET', '/');

      expect(result).to.deep.equal({
        status: 503,
        body: {
          message: 'the database is not reachable',
          details: { code: 'unavailable', errors: {} },
        },
      });
    });
  });
});
