import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import {
  createPipelineRouter,
  getFuelModel,
  getRaceState,
  getRecentEvents,
  getStrategy,
  getTireModel,
} from './pipeline.js';

const STRATEGY = { sessionKey: '4242:0', laps: [] };
const FUEL_MODEL = { fuelPerLap: 2.1 };
const TIRE_MODEL = { degradationPerLap: 0.05 };
const EVENTS = [{ type: 'hero:lap_complete', sessionId: '4242:0', lapNumber: 3 }];
const PLAYER = { sessionKey: '4242:0', carIdx: 3 };
const RIVAL = { sessionKey: '4242:0', carIdx: 5 };

function snapshotWithSession(sessionId: string | null) {
  return {
    session: sessionId === null ? null : { sessionId, playerCarIdx: 3 },
    field: {},
    hero: null,
    signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
  };
}

describe('pipeline handlers', () => {
  let getSnapshot: SinonStub;
  let strategySnapshot: SinonStub;
  let fuelSnapshot: SinonStub;
  let tireSnapshot: SinonStub;
  let recent: SinonStub;
  let status: SinonStub;
  let json: SinonStub;
  let req: Request;
  let res: Response;
  const next = (() => {}) as NextFunction;

  /** The view's session: its race state, and analysis for the player car only (one client). */
  const context = () => {
    const playerCar = () => getSnapshot().session?.playerCarIdx ?? null;
    const analysis = {
      strategy: { snapshot: strategySnapshot },
      fuelModel: { getSnapshot: fuelSnapshot },
      tireModel: { getSnapshot: tireSnapshot },
    };
    return {
      race: {
        getSnapshot,
        analysedCar: (carIdx: number) =>
          carIdx === playerCar()
            ? { hero: getSnapshot().hero, pitWindowOpen: getSnapshot().signals.pitWindowOpen }
            : null,
      },
      telemetry: { sessionInfo: null },
      pipeline: {
        analysisOf: (carIdx: number | null) =>
          carIdx !== null && carIdx === playerCar() ? analysis : null,
      },
      playerCar,
    };
  };

  beforeEach(() => {
    getSnapshot = stub().returns(snapshotWithSession('4242:0'));
    strategySnapshot = stub().returns(STRATEGY);
    fuelSnapshot = stub().returns(FUEL_MODEL);
    tireSnapshot = stub().returns(TIRE_MODEL);
    recent = stub().resolves(EVENTS);
    json = stub();
    status = stub().returns({ json });
    req = {
      app: {
        sessions: { get: () => context() },
        raceEvents: { recent },
      },
    } as unknown as Request;
    res = { json, status, locals: { view: PLAYER } } as unknown as Response;
  });

  afterEach(() => {
    restore();
  });

  describe('getStrategy', () => {
    it(`should respond with the strategy snapshot ${TestTypes.ORCHESTRATION}`, () => {
      getStrategy(req, res, next);

      assert.calledOnce(strategySnapshot);
      assert.calledOnceWithExactly(json, STRATEGY);
    });
  });

  describe('getRaceState', () => {
    it(`should respond with the in-memory race state snapshot ${TestTypes.ORCHESTRATION}`, () => {
      const snapshot = snapshotWithSession('4242:0');
      getSnapshot.returns(snapshot);

      getRaceState(req, res, next);

      assert.calledOnceWithExactly(json, snapshot);
    });

    it(`should give a view of another car that car as the hero, without car data ${TestTypes.ORCHESTRATION}`, () => {
      const snapshot = {
        ...snapshotWithSession('4242:0'),
        field: { 5: { carIdx: 5, position: 2 } },
      };
      getSnapshot.returns(snapshot);
      res.locals.view = RIVAL;

      getRaceState(req, res, next);

      expect(json.firstCall.args[0].hero).to.include({
        carIdx: 5,
        position: 2,
        fuelLevel: null,
        throttle: null,
      });
    });

    it(`should respond with the snapshot even when there is no session ${TestTypes.ORCHESTRATION}`, () => {
      const snapshot = snapshotWithSession(null);
      getSnapshot.returns(snapshot);

      getRaceState(req, res, next);

      assert.calledOnceWithExactly(json, snapshot);
      assert.notCalled(status);
    });
  });

  describe('getFuelModel', () => {
    it(`should respond with the fuel model snapshot when a session is running ${TestTypes.ORCHESTRATION}`, () => {
      getFuelModel(req, res, next);

      assert.calledOnceWithExactly(json, FUEL_MODEL);
      assert.notCalled(status);
    });

    it(`should respond 404 with a null body and not read the model when there is no session ${TestTypes.ORCHESTRATION}`, () => {
      getSnapshot.returns(snapshotWithSession(null));

      getFuelModel(req, res, next);

      assert.calledOnceWithExactly(status, 404);
      assert.calledOnceWithExactly(json, null);
      assert.notCalled(fuelSnapshot);
    });

    it(`should respond 404 when the session has an empty id ${TestTypes.ORCHESTRATION}`, () => {
      getSnapshot.returns(snapshotWithSession(''));

      getFuelModel(req, res, next);

      assert.calledOnceWithExactly(status, 404);
    });
  });

  describe('getTireModel', () => {
    it(`should respond with the tire model snapshot when a session is running ${TestTypes.ORCHESTRATION}`, () => {
      getTireModel(req, res, next);

      assert.calledOnceWithExactly(json, TIRE_MODEL);
      assert.notCalled(status);
    });

    it(`should respond 404 with a null body and not read the model when there is no session ${TestTypes.ORCHESTRATION}`, () => {
      getSnapshot.returns(snapshotWithSession(null));

      getTireModel(req, res, next);

      assert.calledOnceWithExactly(status, 404);
      assert.calledOnceWithExactly(json, null);
      assert.notCalled(tireSnapshot);
    });
  });

  describe('getRecentEvents', () => {
    it(`should ask for the newest 20 events of the current session ${TestTypes.ORCHESTRATION}`, async () => {
      await getRecentEvents(req, res, next);

      assert.calledOnceWithExactly(recent, '4242:0', 20);
    });

    it(`should respond with the events the publisher returns ${TestTypes.ORCHESTRATION}`, async () => {
      await getRecentEvents(req, res, next);

      assert.calledOnceWithExactly(json, EVENTS);
    });

    it(`should leave out hero events for a view of another car ${TestTypes.ORCHESTRATION}`, async () => {
      res.locals.view = RIVAL;

      await getRecentEvents(req, res, next);

      assert.calledOnceWithExactly(json, []);
    });

    it(`should respond with an empty list without reading events when there is no session ${TestTypes.ORCHESTRATION}`, async () => {
      getSnapshot.returns(snapshotWithSession(null));

      await getRecentEvents(req, res, next);

      assert.calledOnceWithExactly(json, []);
      assert.notCalled(recent);
    });

    it(`should reject so Express 5 forwards the error when reading the events fails ${TestTypes.ORCHESTRATION}`, async () => {
      const failure = new Error('redis down');
      recent.rejects(failure);

      const error = await (getRecentEvents(req, res, next) as unknown as Promise<void>).then(
        () => null,
        (err: unknown) => err,
      );

      expect(error).to.equal(failure);
      assert.notCalled(json);
    });
  });
});

describe('createPipelineRouter', () => {
  const app = () => {
    const session = {
      key: '4242:0',
      race: {
        getSnapshot: () => ({
          session: { sessionId: '4242:0', playerCarIdx: 3 },
          field: {},
          hero: null,
        }),
        analysedCar: () => null,
      },
      telemetry: { sessionKey: '4242:0', sessionInfo: null },
      pipeline: {
        analysisOf: (carIdx: number | null) =>
          carIdx === 3 ? { strategy: { snapshot: () => ({ laps: [] }) } } : null,
      },
      playerCar: () => 3,
    };
    return { sessions: { get: () => session }, raceEvents: { recent: async () => [] } };
  };
  const allow: RequestHandler = (_req, _res, next) => next();
  const liveAs =
    (view: { sessionKey: string; carIdx: number | null }): RequestHandler =>
    (_req, res, next) => {
      res.locals.view = view;
      next();
    };
  const refuseLive: RequestHandler = (_req, res) =>
    void res.status(404).json({ message: 'No live session' });

  for (const path of ['/strategy', '/race-state', '/fuel-model', '/tire-model', '/events/recent']) {
    it(`should refuse an anonymous caller at ${path} ${TestTypes.ORCHESTRATION}`, async () => {
      const router = createPipelineRouter({
        requireUser: refuseUser,
        requireLive: allow,
      }) as unknown as RequestHandler;
      expect((await callRouter(router, app(), 'GET', path)).status).to.equal(401);
    });

    it(`should answer 404 at ${path} to a caller with no view ${TestTypes.ORCHESTRATION}`, async () => {
      const router = createPipelineRouter({
        requireUser: allow,
        requireLive: refuseLive,
      }) as unknown as RequestHandler;
      expect(await callRouter(router, app(), 'GET', path)).to.deep.equal({
        status: 404,
        body: { message: 'No live session' },
      });
    });
  }

  it(`should serve the strategy to a view of the player car ${TestTypes.ORCHESTRATION}`, async () => {
    const router = createPipelineRouter({
      requireUser: allow,
      requireLive: liveAs(PLAYER),
    }) as unknown as RequestHandler;
    expect(await callRouter(router, app(), 'GET', '/strategy')).to.deep.equal({
      status: 200,
      body: { laps: [] },
    });
  });

  for (const path of ['/strategy', '/fuel-model', '/tire-model']) {
    it(`should answer 404 at ${path} to a view of another car ${TestTypes.ORCHESTRATION}`, async () => {
      const router = createPipelineRouter({
        requireUser: allow,
        requireLive: liveAs(RIVAL),
      }) as unknown as RequestHandler;
      expect(await callRouter(router, app(), 'GET', path)).to.deep.equal({
        status: 404,
        body: { message: 'No telemetry from this car' },
      });
    });
  }

  it(`should serve the race state to a view of another car ${TestTypes.ORCHESTRATION}`, async () => {
    const router = createPipelineRouter({
      requireUser: allow,
      requireLive: liveAs(RIVAL),
    }) as unknown as RequestHandler;
    expect((await callRouter(router, app(), 'GET', '/race-state')).status).to.equal(200);
  });
});
