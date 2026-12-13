import { expect } from 'chai';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { error_middleware } from '../middleware/error_handler.js';
import { MetricError, type MetricRow } from '../types/metrics.js';
import { createMetricsRouter } from './metrics.js';

const ROW = { id: 5, name: 'Stint pace', definition: { shape: 'value' } } as unknown as MetricRow;

interface Result {
  status: number;
  body: unknown;
}

const pass: RequestHandler = (_req, _res, next) => next();

/**
 * Runs one request through the router with plain request/response objects (no network). An error the router passes
 * on goes through the real error_middleware, so the result is what a client would receive.
 */
function call(
  router: RequestHandler,
  metrics: Record<string, SinonStub>,
  method: string,
  url: string,
  init: { query?: Record<string, string>; body?: unknown } = {},
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const logger = { warn: stub(), error: stub() };
    const res = {
      statusCode: 200,
      headersSent: false,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        resolve({ status: this.statusCode, body });
        return this;
      },
      end() {
        resolve({ status: this.statusCode, body: undefined });
        return this;
      },
    };
    const req = {
      method,
      url,
      originalUrl: url,
      headers: {},
      query: init.query ?? {},
      body: init.body,
      app: { metrics, logger },
      logger,
    };
    const next: NextFunction = (err?: unknown) => {
      if (err === undefined || err === 'route' || err === 'router') return reject(new Error(`no route for ${method} ${url}`));
      error_middleware(err, req as unknown as Request, res as unknown as Response, () => reject(err));
    };
    router(req as unknown as Request, res as unknown as Response, next);
  });
}

describe('createMetricsRouter', () => {
  let metrics: Record<string, SinonStub>;
  let router: RequestHandler;

  beforeEach(() => {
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
      liveSessionKey: stub().returns('77:0'),
      drivingTime: stub().resolves([{ driverId: 'a', driverName: 'A', seconds: 600, stints: 1, laps: 5 }]),
    };
    router = createMetricsRouter({ requireUser: pass }) as unknown as RequestHandler;
  });

  afterEach(() => {
    restore();
  });

  describe('auth', () => {
    it(`should answer 401 and leave the service alone when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const refuse: RequestHandler = (_req, res) => void res.status(401).json({ message: 'Sign in required' });
      const guarded = createMetricsRouter({ requireUser: refuse }) as unknown as RequestHandler;

      const result = await call(guarded, metrics, 'GET', '/');

      expect(result).to.deep.equal({ status: 401, body: { message: 'Sign in required' } });
      assert.notCalled(metrics.list);
    });
  });

  describe('GET /', () => {
    it(`should list the metrics ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await call(router, metrics, 'GET', '/')).to.deep.equal({ status: 200, body: { metrics: [ROW] } });
    });
  });

  describe('GET /sessions', () => {
    it(`should list sessions with the live key, 30 by default ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/sessions');

      expect(result).to.deep.equal({ status: 200, body: { live: '77:0', sessions: [] } });
      assert.calledOnceWithExactly(metrics.sessions, 30);
    });

    it(`should pass a numeric limit through ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/sessions', { query: { limit: '5' } });

      assert.calledOnceWithExactly(metrics.sessions, 5);
    });

    it(`should not read "sessions" as a metric id ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, metrics, 'GET', '/sessions');

      assert.notCalled(metrics.get);
    });
  });

  describe('GET /sessions/:key/targets', () => {
    it(`should list the session's cars and drivers ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/sessions/77%3A0/targets');

      expect(result.body).to.deep.equal({ cars: [], drivers: [] });
      assert.calledOnceWithExactly(metrics.targets, '77:0');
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

    for (const carIdx of ['-1', 'x', '1.5']) {
      it(`should answer 400 for car ${carIdx} ${TestTypes.ORCHESTRATION}`, async () => {
        const result = await call(router, metrics, 'GET', `/sessions/77%3A0/cars/${carIdx}/drivers`);

        expect(result.status).to.equal(400);
        expect(result.body).to.have.property('message', 'car must be an integer');
        assert.notCalled(metrics.drivingTime);
      });
    }

    it(`should answer 401 and leave the service alone when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const refuse: RequestHandler = (_req, res) => void res.status(401).json({ message: 'Sign in required' });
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
      await call(router, metrics, 'GET', '/5/evaluate', { query: { session: '42:1', car: '3', driver: '841653' } });

      assert.calledOnceWithExactly(metrics.evaluate, ROW, '42:1', { carIdx: 3, driverId: '841653' });
    });

    it(`should answer 400 when there is no session and none is live ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.liveSessionKey.returns(null);

      const result = await call(router, metrics, 'GET', '/5/evaluate');

      expect(result).to.deep.equal({
        status: 400,
        body: { message: 'no session: pass ?session=', details: { code: 'invalid', errors: {} } },
      });
    });

    it(`should answer 400 when the car is not an integer ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'GET', '/5/evaluate', { query: { car: 'x' } });

      expect(result.status).to.equal(400);
      expect(result.body).to.have.property('message', 'car must be an integer');
    });
  });

  describe('POST /', () => {
    it(`should create the metric and answer 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const body = { name: 'Stint pace', definition: {}, exposed: false };

      const result = await call(router, metrics, 'POST', '/', { body });

      expect(result).to.deep.equal({ status: 201, body: ROW });
      assert.calledOnceWithExactly(metrics.create, {
        name: 'Stint pace',
        description: undefined,
        definition: {},
        exposed: false,
        slug: undefined,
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
      const result = await call(router, metrics, 'PUT', '/5', { body: { name: 'Renamed', definition: {} } });

      expect(result.status).to.equal(200);
      assert.calledOnceWithMatch(metrics.update, 5, { name: 'Renamed' });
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
      assert.calledOnceWithExactly(metrics.delete, 5);
    });
  });

  describe('POST /:id/clone', () => {
    it(`should clone the metric and answer 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, metrics, 'POST', '/5/clone');

      expect(result).to.deep.equal({ status: 201, body: ROW });
    });
  });

  describe('errors from the service', () => {
    it(`should answer a service MetricError with its status and details ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.delete.rejects(new MetricError('builtin', 'built-in metrics cannot be deleted'));

      const result = await call(router, metrics, 'DELETE', '/5');

      expect(result).to.deep.equal({
        status: 403,
        body: { message: 'built-in metrics cannot be deleted', details: { code: 'builtin', errors: {} } },
      });
    });

    it(`should show the message of an unavailable database ${TestTypes.ORCHESTRATION}`, async () => {
      metrics.list.rejects(new MetricError('unavailable', 'the database is not reachable'));

      const result = await call(router, metrics, 'GET', '/');

      expect(result).to.deep.equal({
        status: 503,
        body: { message: 'the database is not reachable', details: { code: 'unavailable', errors: {} } },
      });
    });
  });
});
