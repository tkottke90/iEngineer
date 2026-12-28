import { expect } from 'chai';
import { assert, stub } from 'sinon';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { createAgentTokensRouter } from './agent-tokens.js';

describe('agent tokens router', () => {
  const router = (requireUser: RequestHandler = passUser) =>
    createAgentTokensRouter({ requireUser }) as unknown as RequestHandler;

  const signedIn: RequestHandler = (req, _res, next) => {
    req.user = { id: 7 } as never;
    next();
  };

  const daos = (mcpTokens: Record<string, unknown>) => ({ dao: { mcpTokens, users: {} } });

  it(`should answer 401 and read nothing when not signed in ${TestTypes.ORCHESTRATION}`, async () => {
    const listByUser = stub();

    const result = await callRouter(router(refuseUser), daos({ listByUser }), 'GET', '/');

    expect(result.status).to.equal(401);
    assert.notCalled(listByUser);
  });

  it(`should refuse a token with no scope, an unknown one or another lifetime ${TestTypes.ORCHESTRATION}`, async () => {
    const createWithin = stub();
    for (const body of [
      { name: 'a', scopes: [], days: 90 },
      { name: 'a', scopes: ['admin'], days: 90 },
      { name: 'a', scopes: ['overlays:read'], days: 9999 },
      { name: '  ', scopes: ['overlays:read'], days: 90 },
    ]) {
      const result = await callRouter(router(signedIn), daos({ createWithin }), 'POST', '/', {
        body,
      });
      expect(result.status, JSON.stringify(body)).to.equal(400);
    }
    assert.notCalled(createWithin);
  });

  it(`should answer 409 at the limit ${TestTypes.ORCHESTRATION}`, async () => {
    const createWithin = stub().resolves(null);

    const result = await callRouter(router(signedIn), daos({ createWithin }), 'POST', '/', {
      body: { name: 'a', scopes: ['overlays:read'], days: 90 },
    });

    expect(result.status).to.equal(409);
  });

  it(`should revoke only as the caller and answer 404 otherwise ${TestTypes.ORCHESTRATION}`, async () => {
    const remove = stub().resolves(false);

    const result = await callRouter(router(signedIn), daos({ delete: remove }), 'DELETE', '/3');

    expect(result.status).to.equal(404);
    assert.calledOnceWithExactly(remove, 7, 3);
  });

  it(`should end a revoked token's wait and drop its queued events ${TestTypes.ORCHESTRATION}`, async () => {
    const release = stub();
    const forget = stub();

    const result = await callRouter(
      router(signedIn),
      {
        ...daos({ delete: stub().resolves(true) }),
        agentEvents: { release },
        agentWebhooks: { forget },
      },
      'DELETE',
      '/3',
    );

    expect(result.status).to.equal(204);
    assert.calledOnceWithExactly(release, 3);
    assert.calledOnceWithExactly(forget, 3);
  });

  it(`should remove only the caller's own webhook ${TestTypes.ORCHESTRATION}`, async () => {
    const remove = stub().resolves(true);
    const app = { ...daos({ listByUser: stub().resolves([]) }), agentWebhooks: { remove } };

    const result = await callRouter(router(signedIn), app, 'DELETE', '/3/webhook');

    expect(result.status).to.equal(404);
    assert.notCalled(remove);
  });
});
