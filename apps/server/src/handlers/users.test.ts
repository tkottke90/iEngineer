import { expect } from 'chai';
import { assert, stub, type SinonStub } from 'sinon';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { createUsersRouter } from './users.js';

const row = (id: number, displayName: string) => ({
  id,
  displayName,
  sub: `sub-${id}`,
  iracing_id: null,
  iracingName: null,
  iracingPendingId: null,
  iracingPendingName: null,
  iracingPendingReason: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

describe('users router', () => {
  let findAll: SinonStub;
  let app: Record<string, unknown>;

  beforeEach(() => {
    findAll = stub().resolves([row(2, 'Ben'), row(1, 'Ana'), row(3, 'Ana')]);
    app = { dao: { users: { findAll } } };
  });

  const router = (requireUser: RequestHandler = passUser) =>
    createUsersRouter({ requireUser }) as unknown as RequestHandler;

  it(`should list users by name with only their id and display name ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), app, 'GET', '/');

    expect(result).to.deep.equal({
      status: 200,
      body: {
        users: [
          { id: 1, displayName: 'Ana' },
          { id: 3, displayName: 'Ana' },
          { id: 2, displayName: 'Ben' },
        ],
      },
    });
  });

  it(`should answer 401 and read no users when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(refuseUser), app, 'GET', '/');

    expect(result.status).to.equal(401);
    assert.notCalled(findAll);
  });

  it(`should pass on a database failure as a server error ${TestTypes.ORCHESTRATION}`, async () => {
    findAll.rejects(new Error('connect ECONNREFUSED'));

    const result = await callRouter(router(), app, 'GET', '/');

    expect(result.status).to.equal(500);
  });
});
