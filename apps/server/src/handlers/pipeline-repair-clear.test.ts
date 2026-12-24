import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { ADMIN, JANE, accessApp } from '../../test/helpers/session-access.js';
import { createRequireLive } from '../live-viewers.js';
import { createPipelineRouter } from './pipeline.js';

const VIEW = { sessionKey: '77:0', carIdx: 3 };
const CLEARED = { leftS: 80, optLeftS: 20, seenLeftS: 100, seenOptLeftS: 20, seenAt: 1000 };

describe('POST /strategy/repair/clear', () => {
  let reporting: SinonStub;
  let clear: SinonStub;
  let publish: SinonStub;
  let carsFor: SinonStub;
  let hasAnalysis: boolean;

  const app = () => ({
    ...accessApp(carsFor),
    raceEvents: { publish },
    sessions: {
      get: () => ({
        race: { getSnapshot: () => ({ session: { sessionId: '77:0' } }) },
        pipeline: {
          analysisOf: (car: number) =>
            hasAnalysis && car === 3
              ? {
                  strategy: { reportingRepair: reporting, clearHeldRepair: clear },
                  frames: () => ({
                    live: { sessionTime: 123.4, lapCompleted: 5, lapDistPct: 0.4 },
                  }),
                }
              : null,
        },
      }),
    },
  });
  const router = (requireUser = asUser(JANE)) =>
    createPipelineRouter({
      requireUser,
      requireLive: createRequireLive(() => ({ viewFor: async () => VIEW })),
    }) as unknown as Parameters<typeof callRouter>[0];
  const post = (requireUser = asUser(JANE), body: unknown = VIEW) =>
    callRouter(router(requireUser), app(), 'POST', '/strategy/repair/clear', { body });

  beforeEach(() => {
    reporting = stub().returns(false);
    clear = stub().returns(CLEARED);
    publish = stub().resolves();
    carsFor = stub().resolves([3]);
    hasAnalysis = true;
  });

  afterEach(() => restore());

  it(`should refuse a request without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await post(refuseUser);
    expect(res.status).to.equal(401);
    assert.notCalled(clear);
  });

  it(`should clear the held repair time and publish who did it, and what was cleared ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await post();
    expect(res).to.deep.equal({ status: 200, body: { cleared: { leftS: 80, optLeftS: 20 } } });
    assert.calledOnce(publish);
    const [event, sessionId] = publish.firstCall.args as [Record<string, unknown>, string];
    expect(sessionId).to.equal('77:0');
    expect(event).to.deep.equal({
      type: 'hero:repair_cleared',
      sessionId: '77:0',
      carIdx: 3,
      sessionTime: 123.4,
      lapNumber: 5,
      lapDistPct: 0.4,
      payload: { userId: 7, name: 'Jane Doe', clearedS: 80, optClearedS: 20, seenAt: 1000 },
    });
  });

  it(`should answer as missing for a car the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves([4]);
    const res = await post();
    expect(res).to.deep.equal({ status: 404, body: { message: 'Session not found', details: {} } });
    assert.notCalled(clear);
    assert.notCalled(publish);
  });

  it(`should let an admin clear any car ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves([]);
    const res = await post(asUser(ADMIN));
    expect(res.status).to.equal(200);
    assert.calledOnce(publish);
  });

  it(`should refuse with repair_reported while the game is reporting the repair time ${TestTypes.ORCHESTRATION}`, async () => {
    reporting.returns(true);
    const res = await post();
    expect(res).to.deep.equal({
      status: 409,
      body: {
        message: 'The game is reporting the repair time',
        details: { code: 'repair_reported' },
      },
    });
    assert.notCalled(clear);
    assert.notCalled(publish);
  });

  it(`should refuse with nothing_held when no repair time is held ${TestTypes.ORCHESTRATION}`, async () => {
    clear.returns(null);
    const res = await post();
    expect(res).to.deep.equal({
      status: 409,
      body: { message: 'No repair time is held for this car', details: { code: 'nothing_held' } },
    });
    assert.notCalled(publish);
  });

  it(`should answer 404 for a car with no analysis ${TestTypes.ORCHESTRATION}`, async () => {
    hasAnalysis = false;
    const res = await post();
    expect(res).to.deep.equal({ status: 404, body: { message: 'Session not found', details: {} } });
  });

  it(`should clear the car the page names, not the caller's own view ${TestTypes.ORCHESTRATION}`, async () => {
    // The view says car 9; the page names car 3.
    const other = createPipelineRouter({
      requireUser: asUser(JANE),
      requireLive: createRequireLive(() => ({
        viewFor: async () => ({ sessionKey: '1:0', carIdx: 9 }),
      })),
    }) as unknown as Parameters<typeof callRouter>[0];
    const res = await callRouter(other, app(), 'POST', '/strategy/repair/clear', { body: VIEW });
    expect(res.status).to.equal(200);
    assert.calledOnce(clear);
  });

  it(`should refuse a body that does not name a session and a car ${TestTypes.ORCHESTRATION}`, async () => {
    for (const body of [null, {}, { sessionKey: '77:0' }, { sessionKey: '77:0', carIdx: '3' }]) {
      const res = await post(asUser(JANE), body);
      expect(res.status, JSON.stringify(body)).to.equal(400);
    }
    assert.notCalled(clear);
  });

  it(`should still answer when the event cannot be published ${TestTypes.ORCHESTRATION}`, async () => {
    publish.rejects(new Error('redis down'));
    const res = await post();
    expect(res.status).to.equal(200);
  });
});
