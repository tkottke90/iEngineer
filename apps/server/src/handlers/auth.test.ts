import type { NextFunction, Request, Response } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { UserDTO } from '../dto/users.dto.js';
import { createLogoutHandler } from './auth.js';

const USER = { id: 7, sub: 'user-sub', displayName: 'Jane Racer' } as unknown as UserDTO;

describe('createLogoutHandler', () => {
  let isAuthConfigured: SinonStub<[], boolean>;
  let identifyUser: SinonStub;
  let endSession: SinonStub;
  let disconnectUser: SinonStub;
  let req: Request;
  let res: Response & { redirect: SinonStub };
  const next = stub() as unknown as NextFunction;

  beforeEach(() => {
    isAuthConfigured = stub<[], boolean>().returns(true);
    identifyUser = stub().resolves(USER);
    endSession = stub().resolves('https://auth.homelab.lan/end-session');
    disconnectUser = stub();
    req = {
      app: { wss: { disconnectUser } },
      logger: { debug: stub() },
    } as unknown as Request;
    res = { redirect: stub() } as unknown as Response & { redirect: SinonStub };
  });

  afterEach(() => {
    restore();
  });

  const run = () => createLogoutHandler({ isAuthConfigured, identifyUser, endSession })(req, res, next);

  it(`should close the identified user's sockets after ending the session ${TestTypes.ORCHESTRATION}`, async () => {
    await run();

    assert.calledOnceWithExactly(disconnectUser, 'user-sub');
    assert.callOrder(identifyUser, endSession, disconnectUser);
  });

  it(`should redirect to where ending the session points ${TestTypes.ORCHESTRATION}`, async () => {
    await run();

    assert.calledOnceWithExactly(res.redirect, 'https://auth.homelab.lan/end-session');
  });

  it(`should end the session and close no sockets when no user can be identified ${TestTypes.ORCHESTRATION}`, async () => {
    identifyUser.resolves(undefined);

    await run();

    assert.calledOnce(endSession);
    assert.notCalled(disconnectUser);
    assert.calledOnce(res.redirect);
  });

  it(`should not try to identify the user when auth is not configured ${TestTypes.ORCHESTRATION}`, async () => {
    isAuthConfigured.returns(false);

    await run();

    assert.notCalled(identifyUser);
    assert.notCalled(disconnectUser);
    assert.calledOnce(res.redirect);
  });
});
