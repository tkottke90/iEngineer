import { expect } from 'chai';
import { assert, stub, type SinonStub } from 'sinon';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { ClientError } from '../entities/client-registry.js';
import { createClientsRouter } from './clients.js';

const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';

/** Stands in for requireDesktopUser, signing every request in as Jane. */
const asDesktopUser: RequestHandler = (_req, res, next) => {
  res.locals.desktopUser = { id: 7, displayName: 'Jane Doe' };
  next();
};

describe('clients router', () => {
  let register: SinonStub;
  let unregister: SinonStub;
  let app: Record<string, unknown>;

  beforeEach(() => {
    register = stub().resolves();
    unregister = stub().resolves();
    app = { clients: { register, unregister } };
  });

  const router = (requireDesktopUser: RequestHandler = asDesktopUser) =>
    createClientsRouter({ requireDesktopUser }) as unknown as RequestHandler;

  describe('PUT /:clientId', () => {
    it(`should register the client to the signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`);
      expect(result).to.deep.equal({
        status: 200,
        body: { clientId: CLIENT, user: { displayName: 'Jane Doe' } },
      });
      assert.calledOnceWithExactly(register, CLIENT, 7);
    });

    it(`should refuse a replay's id with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/replay-${CLIENT}`);
      expect(result.status).to.equal(400);
      assert.notCalled(register);
    });

    it(`should refuse an id that is not a UUID with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', '/sim-client');
      expect(result.status).to.equal(400);
    });

    it(`should answer 503 when the registry cannot write ${TestTypes.ORCHESTRATION}`, async () => {
      register.rejects(
        new ClientError('The client could not be registered: the database is unavailable'),
      );
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`);
      expect(result.status).to.equal(503);
      expect((result.body as { message: string }).message).to.equal(
        'The client could not be registered: the database is unavailable',
      );
    });

    it(`should not register without a desktop user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), app, 'PUT', `/${CLIENT}`);
      expect(result.status).to.equal(401);
      assert.notCalled(register);
    });
  });

  describe('DELETE /:clientId', () => {
    it(`should unregister the client for the signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'DELETE', `/${CLIENT}`);
      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(unregister, CLIENT, 7);
    });

    it(`should refuse an id that is not a UUID with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'DELETE', '/legacy');
      expect(result.status).to.equal(400);
      assert.notCalled(unregister);
    });
  });
});
