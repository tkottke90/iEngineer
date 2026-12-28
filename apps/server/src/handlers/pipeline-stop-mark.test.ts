import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { JANE, accessApp } from '../../test/helpers/session-access.js';
import { createRequireLive } from '../live-viewers.js';
import { createPipelineRouter } from './pipeline.js';

const VIEW = { sessionKey: '77:0', carIdx: 3 };

describe('PUT /strategy/stops', () => {
  let carsFor: SinonStub;
  let setMark: SinonStub;
  let applied: SinonStub;

  const app = () => ({
    ...accessApp(carsFor),
    dao: { ...accessApp(carsFor).dao, stops: { setMark } },
    sessions: {
      get: () => ({
        pipeline: {
          analysisOf: (car: number) =>
            car === 3
              ? {
                  strategy: {
                    snapshot: () => ({
                      fuel: { tankCapacity: 75 },
                      pit: { nextStop: { currentLap: 100 } },
                    }),
                  },
                  setMark: applied,
                }
              : null,
        },
      }),
    },
  });
  const put = (body: Record<string, unknown>, requireUser = asUser(JANE)) =>
    callRouter(
      createPipelineRouter({
        requireUser,
        requireLive: createRequireLive(() => ({ viewFor: async () => VIEW })),
      }) as unknown as Parameters<typeof callRouter>[0],
      app(),
      'PUT',
      '/strategy/stops',
      { body: { ...VIEW, ...body } },
    );

  beforeEach(() => {
    carsFor = stub().resolves([3]);
    setMark = stub().resolves();
    applied = stub();
  });

  afterEach(() => restore());

  it(`should store a splash and apply it to the analysis ${TestTypes.ORCHESTRATION}`, async () => {
    const res = await put({ lap: 80, mark: 'splash', litres: 12 });
    const mark = { lap: 80, mark: 'splash', litres: 12 };
    expect(res).to.deep.equal({ status: 200, body: { mark } });
    assert.calledOnceWithExactly(setMark, '77:0', 3, 80, mark, 'Jane Doe');
    assert.calledOnceWithExactly(applied, 80, mark);
  });

  it(`should remove a mark ${TestTypes.ORCHESTRATION}`, async () => {
    await put({ lap: 80, mark: null });
    assert.calledOnceWithExactly(applied, 80, null);
  });

  for (const [what, body] of [
    ['a splash with no litres', { lap: 80, mark: 'splash' }],
    ['more litres than the tank holds', { lap: 80, mark: 'splash', litres: 90 }],
    ['a last stop after the current lap', { lap: 101, mark: 'entered' }],
    ['an unknown mark', { lap: 80, mark: 'half' }],
  ] as const) {
    it(`should refuse ${what} ${TestTypes.ORCHESTRATION}`, async () => {
      expect((await put(body)).status).to.equal(400);
      assert.notCalled(setMark);
    });
  }

  it(`should answer as missing for a car the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves([4]);
    expect((await put({ lap: 80, mark: 'none' })).status).to.equal(404);
    assert.notCalled(setMark);
  });

  it(`should refuse a request without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
    expect((await put({ lap: 80, mark: 'none' }, refuseUser)).status).to.equal(401);
  });

  it(`should not apply a mark the database would not take ${TestTypes.ORCHESTRATION}`, async () => {
    setMark.rejects(new Error('down'));
    expect((await put({ lap: 80, mark: 'none' })).status).to.equal(503);
    assert.notCalled(applied);
  });
});
