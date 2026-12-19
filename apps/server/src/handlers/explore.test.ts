import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, type RouterResult } from '../../test/helpers/router-harness.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import { ExploreConfigSchema } from '../types/config.js';
import { createExploreRouter } from './explore.js';

const { timeoutMs: _t, perUser: _p, live, ...rest } = ExploreConfigSchema.parse(undefined);
const LIMITS = { ...rest, sampleRefetchMs: live.sampleRefetchMs };
const RESULT = {
  shape: 'value',
  value: 90,
  samples: 3,
  cut: {},
  carDataLimited: false,
  sessions: ['77:0'],
  ms: 4,
};
const QUERY = { source: 'laps', field: 'lap_time', aggregation: 'avg', sessions: ['77:0'] };

let carsFor: SinonStub;

let sessions: { get: SinonStub };

const call = (
  router: RequestHandler,
  explore: Record<string, unknown>,
  method: string,
  url: string,
  init: { body?: unknown } = {},
): Promise<RouterResult> =>
  callRouter(
    router,
    {
      explore,
      sessions,
      sessionMembership: { liveViewOf: stub().resolves(null) },
      ...accessApp(carsFor),
    },
    method,
    url,
    init,
  );

const car = (carIdx: number, position: number, classPosition = position, carClassId = 1) => ({
  carIdx,
  position,
  classPosition,
  carClassId,
});

describe('createExploreRouter', () => {
  let explore: {
    limits: typeof LIMITS;
    catalogue: SinonStub;
    sessions: SinonStub;
    run: SinonStub;
    finishedStandings: SinonStub;
  };
  let router: RequestHandler;
  let admin: RequestHandler;

  beforeEach(() => {
    carsFor = stub().resolves([3]);
    explore = {
      limits: LIMITS,
      catalogue: stub().returns({ sources: [], limits: LIMITS }),
      sessions: stub().resolves([{ sessionKey: '88:0' }]),
      run: stub().resolves(RESULT),
      finishedStandings: stub().resolves([]),
    };
    sessions = { get: stub().returns(null) };
    router = createExploreRouter({ requireUser: asUser(JANE) }) as unknown as RequestHandler;
    admin = createExploreRouter({ requireUser: asUser(ADMIN) }) as unknown as RequestHandler;
  });

  afterEach(() => {
    restore();
  });

  it(`should answer 401 and leave the service alone when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const refuse: RequestHandler = (_req, res) =>
      void res.status(401).json({ message: 'Sign in required' });
    const guarded = createExploreRouter({ requireUser: refuse }) as unknown as RequestHandler;

    const result = await call(guarded, explore, 'POST', '/', { body: { query: QUERY } });

    expect(result.status).to.equal(401);
    assert.notCalled(explore.run);
  });

  describe('GET /catalogue', () => {
    it(`should give the catalogue ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await call(router, explore, 'GET', '/catalogue')).to.deep.equal({
        status: 200,
        body: { sources: [], limits: LIMITS },
      });
    });
  });

  describe('POST /', () => {
    it(`should run the query over the caller's cars in the session ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, explore, 'POST', '/', { body: { query: QUERY } });

      expect(result).to.deep.equal({ status: 200, body: RESULT });
      assert.calledOnceWithExactly(
        explore.run,
        7,
        {
          source: 'laps',
          field: 'lap_time',
          aggregation: 'avg',
          sessions: ['77:0'],
          filter: { validForPace: true },
          window: { kind: 'all' },
          groupBy: [],
        },
        new Map([['77:0', [3]]]),
        undefined,
      );
    });

    it(`should resolve relative picks from a live session's standings around the caller's car ${TestTypes.ORCHESTRATION}`, async () => {
      const field = { 1: car(1, 1), 3: car(3, 2), 5: car(5, 3) };
      sessions.get.withArgs('77:0').returns({ race: { getSnapshot: () => ({ field }) } });
      const cars = ['player', 'ahead', 'behind', 9];

      await call(router, explore, 'POST', '/', { body: { query: { ...QUERY, filter: { cars } } } });

      const picks = explore.run.firstCall.args[3];
      expect(picks.get('77:0')).to.deep.equal({
        cars: [3, 1, 5, 9],
        byCar: new Map([
          [3, ['player']],
          [1, ['ahead']],
          [5, ['behind']],
        ]),
        unresolved: [],
      });
    });

    it(`should work out relative picks around relativeTo, without asking for the caller's car ${TestTypes.ORCHESTRATION}`, async () => {
      const field = { 1: car(1, 1), 3: car(3, 2), 5: car(5, 3) };
      sessions.get.withArgs('77:0').returns({ race: { getSnapshot: () => ({ field }) } });
      carsFor.resetHistory();

      await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, filter: { cars: ['player', 'ahead'] }, relativeTo: 5 } },
      });

      expect(explore.run.firstCall.args[3].get('77:0')).to.deep.include({
        cars: [5, 3],
        byCar: new Map([
          [5, ['player']],
          [3, ['ahead']],
        ]),
      });
      // carsFor is asked once, by the session access check, never for the caller's car.
      assert.calledOnce(carsFor);
    });

    it(`should resolve relative picks in a finished session from its standings at the end ${TestTypes.ORCHESTRATION}`, async () => {
      explore.finishedStandings.resolves([
        { carIdx: 3, position: 1, classPosition: 1, className: '1' },
        { carIdx: 4, position: 2, classPosition: 1, className: '2' },
      ]);

      await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, filter: { cars: ['ahead', 'behind'] } } },
      });

      assert.calledOnceWithExactly(explore.finishedStandings, '77:0');
      expect(explore.run.firstCall.args[3].get('77:0')).to.deep.include({
        cars: [4],
        unresolved: [{ pick: 'ahead', sessionKey: '77:0', reason: 'none' }],
      });
    });

    it(`should not look up standings when every pick is a specific car ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, filter: { cars: [2, 4] } } },
      });

      assert.notCalled(explore.finishedStandings);
      expect(explore.run.firstCall.args[3].get('77:0').cars).to.deep.equal([2, 4]);
    });

    it(`should pass each session with its own cars ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.withArgs(7, '78:0').resolves([5]);

      await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, sessions: ['77:0', '78:0'] } },
      });

      expect(explore.run.firstCall.args[2]).to.deep.equal(
        new Map([
          ['77:0', [3]],
          ['78:0', [5]],
        ]),
      );
    });

    it(`should give an admin every car ${TestTypes.ORCHESTRATION}`, async () => {
      await call(admin, explore, 'POST', '/', { body: { query: QUERY } });

      expect(explore.run.firstCall.args[2]).to.deep.equal(new Map([['77:0', 'all']]));
    });

    it(`should answer 400 with each problem keyed by path ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, groupBy: ['track'] } },
      });

      expect(result.status).to.equal(400);
      expect(
        (result.body as { details: { errors: Record<string, string> } }).details.errors,
      ).to.have.property('groupBy.0');
      assert.notCalled(explore.run);
    });

    it(`should answer 400 when the body has no query ${TestTypes.ORCHESTRATION}`, async () => {
      expect((await call(router, explore, 'POST', '/', { body: {} })).status).to.equal(400);
    });

    it(`should answer 404 for a session the caller may not see ${TestTypes.ORCHESTRATION}`, async () => {
      carsFor.withArgs(7, '78:0').resolves(null);

      const result = await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, sessions: ['77:0', '78:0'] } },
      });

      expect(result.status).to.equal(404);
      assert.notCalled(explore.run);
    });

    it(`should run over the caller's newest session when none is given ${TestTypes.ORCHESTRATION}`, async () => {
      await call(router, explore, 'POST', '/', { body: { query: { ...QUERY, sessions: [] } } });

      assert.calledOnceWithExactly(explore.sessions, 1, { userId: 7 });
      expect(explore.run.firstCall.args[1].sessions).to.deep.equal(['88:0']);
    });

    it(`should answer 404 when the caller has no sessions yet ${TestTypes.ORCHESTRATION}`, async () => {
      explore.sessions.resolves([]);

      const result = await call(router, explore, 'POST', '/', {
        body: { query: { ...QUERY, sessions: [] } },
      });

      expect(result.status).to.equal(404);
      expect((result.body as { message: string }).message).to.equal('No sessions yet');
    });
  });
});
