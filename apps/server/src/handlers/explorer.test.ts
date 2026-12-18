import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { accessApp, ADMIN, JANE } from '../../test/helpers/session-access.js';
import type { ExplorerAccess } from '../entities/explorer/explorer-service.js';
import { createExplorerRouter } from './explorer.js';

const SLICE = { state: 'ok', sessionKey: '77:0', lines: [] };

describe('createExplorerRouter', () => {
  let explorer: { slice: SinonStub };
  let carsFor: SinonStub;
  let app: Record<string, unknown>;
  /** The caller's live session, from the membership. */
  let liveViewOf: SinonStub;

  beforeEach(() => {
    explorer = { slice: stub().resolves(SLICE) };
    carsFor = stub().resolves([3]);
    liveViewOf = stub().resolves({ sessionKey: '77:0', carIdx: 3 });
    app = { explorer, sessionMembership: { liveViewOf }, ...accessApp(carsFor) };
  });

  afterEach(() => {
    restore();
  });

  const router = (requireUser: RequestHandler = asUser(JANE)) =>
    createExplorerRouter({ requireUser }) as unknown as RequestHandler;

  /** The access the route handed to `slice`. */
  const accessGiven = (): ExplorerAccess => explorer.slice.firstCall.args[1] as ExplorerAccess;

  it(`should answer the slice for the query ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), app, 'GET', '/', {
      query: { session: '77:0', cars: '0,3', point: 'gap_ahead' },
    });

    expect(result).to.deep.equal({ status: 200, body: SLICE });
    expect(explorer.slice.firstCall.args[0]).to.deep.equal({
      session: '77:0',
      cars: '0,3',
      point: 'gap_ahead',
    });
  });

  it(`should pass only string query values on ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'GET', '/', { query: { cars: ['0', '3'], point: 'lap_time' } });

    expect(explorer.slice.firstCall.args[0]).to.deep.equal({ point: 'lap_time' });
  });

  it(`should list the caller's sessions and see the live one they are bound to ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(), app, 'GET', '/');

    const access = accessGiven();
    expect(access.viewer).to.deep.equal({ userId: 7 });
    expect(access.userId).to.equal(7);
    expect(access.liveKey).to.equal('77:0');
    expect([...((await access.carsOf('77:0')) as Set<number>)]).to.deep.equal([3]);
  });

  it(`should hide the live session from a caller not bound to it ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves(null);
    liveViewOf.resolves(null);

    await callRouter(router(), app, 'GET', '/');

    expect(accessGiven().liveKey).to.equal(null);
  });

  it(`should give an admin every session and car ${TestTypes.ORCHESTRATION}`, async () => {
    await callRouter(router(asUser(ADMIN)), app, 'GET', '/');

    const access = accessGiven();
    expect(access.viewer).to.equal('all');
    expect(await access.carsOf('77:0')).to.equal('all');
  });

  it(`should answer 404 and build no slice for a session the caller is not bound to ${TestTypes.ORCHESTRATION}`, async () => {
    carsFor.resolves(null);

    const result = await callRouter(router(), app, 'GET', '/', { query: { session: '42:0' } });

    expect(result.status).to.equal(404);
    assert.notCalled(explorer.slice);
  });

  it(`should answer 401 and build no slice when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(refuseUser), app, 'GET', '/');

    expect(result.status).to.equal(401);
    assert.notCalled(explorer.slice);
  });
});
