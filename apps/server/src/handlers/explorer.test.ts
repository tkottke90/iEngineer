import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { createExplorerRouter } from './explorer.js';

const SLICE = { state: 'ok', sessionKey: '77:0', lines: [] };

describe('createExplorerRouter', () => {
  let explorer: { slice: SinonStub };

  beforeEach(() => {
    explorer = { slice: stub().resolves(SLICE) };
  });

  afterEach(() => {
    restore();
  });

  const router = (requireUser: RequestHandler = passUser) =>
    createExplorerRouter({ requireUser }) as unknown as RequestHandler;

  it(`should answer the slice for the query ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), { explorer }, 'GET', '/', {
      query: { session: '77:0', cars: '0,3', point: 'gap_ahead' },
    });

    expect(result).to.deep.equal({ status: 200, body: SLICE });
    assert.calledOnceWithExactly(explorer.slice, { session: '77:0', cars: '0,3', point: 'gap_ahead' });
  });

  it(`should pass only string query values on ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), { explorer }, 'GET', '/', { query: { cars: ['0', '3'], point: 'lap_time' } });

    assert.calledOnceWithExactly(explorer.slice, { point: 'lap_time' });
  });

  it(`should answer 401 and build no slice when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(refuseUser), { explorer }, 'GET', '/');

    expect(result.status).to.equal(401);
    assert.notCalled(explorer.slice);
  });
});
