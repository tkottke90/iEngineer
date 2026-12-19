import type { NextFunction, Request, Response } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createRequireUser } from './auth.js';

describe('createRequireUser', () => {
  let json: SinonStub;
  let res: Response & { status: SinonStub };
  let next: NextFunction & SinonStub;
  let authenticate: SinonStub;
  const req = {} as Request;

  beforeEach(() => {
    json = stub();
    res = { status: stub().returns({ json }) } as unknown as Response & { status: SinonStub };
    next = stub() as unknown as NextFunction & SinonStub;
    authenticate = stub();
  });

  afterEach(() => {
    restore();
  });

  it(`should answer 401 when auth is not configured ${TestTypes.ORCHESTRATION}`, () => {
    createRequireUser({ isAuthConfigured: () => false, authenticate })(req, res, next);

    assert.calledOnceWithExactly(res.status, 401);
    assert.calledOnceWithExactly(json, { message: 'Sign in required' });
  });

  it(`should not ask the cookie strategy when auth is not configured ${TestTypes.ORCHESTRATION}`, () => {
    createRequireUser({ isAuthConfigured: () => false, authenticate })(req, res, next);

    assert.notCalled(authenticate);
    assert.notCalled(next);
  });

  it(`should hand the request to the cookie strategy when auth is configured ${TestTypes.ORCHESTRATION}`, () => {
    createRequireUser({ isAuthConfigured: () => true, authenticate })(req, res, next);

    assert.calledOnceWithExactly(authenticate, req, res, next);
    assert.notCalled(res.status);
  });
});
