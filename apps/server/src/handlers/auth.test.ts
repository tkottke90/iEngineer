import type { NextFunction, Request, Response } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import type { UserDTO } from '../dto/users.dto.js';
import type { RequestHandler } from 'express';
import { expect } from 'chai';
import { callRouter } from '../../test/helpers/router-harness.js';
import { AuthRouter, createLogoutHandler, createSignInCallback } from './auth.js';
import { ApiConfig, AuthConfigSchema } from '../types/config.js';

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

  const run = () =>
    createLogoutHandler({ isAuthConfigured, identifyUser, endSession })(req, res, next);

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

describe('createSignInCallback', () => {
  let authenticate: SinonStub;
  let res: Response & { redirect: SinonStub };
  const next = stub() as unknown as NextFunction;

  const requestWith = (auth: Record<string, unknown> = {}) =>
    ({
      app: {
        config: {
          getSection: (name: string) =>
            name === 'auth'
              ? AuthConfigSchema.parse({
                  callbackUrl: 'http://localhost:3000/api/v1/auth/code',
                  ...auth,
                })
              : ApiConfig.parse(undefined),
        },
      },
    }) as unknown as Request;

  beforeEach(() => {
    authenticate = stub().returns((_req: Request, _res: Response, done: NextFunction) => done());
    res = { redirect: stub() } as unknown as Response & { redirect: SinonStub };
  });

  afterEach(() => {
    restore();
  });

  it(`should send a failed sign-in to the app with ?login=failed ${TestTypes.ORCHESTRATION}`, () => {
    const [finish] = createSignInCallback({ authenticate });

    finish(requestWith({ redirectUrl: 'http://localhost:5173' }), res, next);

    assert.calledOnceWithExactly(authenticate, {
      session: false,
      failureRedirect: 'http://localhost:5173/?login=failed',
    });
  });

  it(`should send the browser to the app after signing in ${TestTypes.ORCHESTRATION}`, () => {
    const [, done] = createSignInCallback({ authenticate });

    done(requestWith({ redirectUrl: 'http://localhost:5173' }), res, next);

    assert.calledOnceWithExactly(res.redirect, 'http://localhost:5173');
  });

  it(`should send the browser to / without an app URL ${TestTypes.ORCHESTRATION}`, () => {
    const [, done] = createSignInCallback({ authenticate });

    done(requestWith(), res, next);

    assert.calledOnceWithExactly(res.redirect, '/');
  });
});

describe('GET /auth/desktop', () => {
  const appWith = (auth: Record<string, unknown> = {}) => ({
    config: {
      getSection: () =>
        AuthConfigSchema.parse({ callbackUrl: 'http://localhost:3000/api/v1/auth/code', ...auth }),
    },
  });

  it(`should answer the desktop provider's issuer and client id ${TestTypes.UNIT}`, async () => {
    const desktop = {
      issuer: 'https://auth.example/application/o/iengineer-desktop/',
      clientId: 'iengineer-desktop',
    };
    const result = await callRouter(
      AuthRouter as unknown as RequestHandler,
      appWith({ desktop }),
      'GET',
      '/desktop',
    );
    expect(result).to.deep.equal({ status: 200, body: desktop });
  });

  it(`should answer 404 when desktop sign-in is not configured ${TestTypes.UNIT}`, async () => {
    const result = await callRouter(
      AuthRouter as unknown as RequestHandler,
      appWith(),
      'GET',
      '/desktop',
    );
    expect(result).to.deep.equal({
      status: 404,
      body: { message: 'Desktop sign-in is not configured' },
    });
  });
});
