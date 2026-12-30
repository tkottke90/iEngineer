import { expect } from 'chai';
import { assert, stub, type SinonStub } from 'sinon';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { createHash } from 'node:crypto';
import { RedisConfigSchema } from '../types/config.js';
import { CredentialsError } from '../entities/client-credentials.js';
import { ClientError } from '../entities/client-registry.js';
import { createClientsRouter } from './clients.js';
import {
  CLIENT_VERSION_HEADER,
  REGISTRATION_HEADER,
  SERVER_MAJOR,
  SERVER_VERSION,
} from '../version.js';

const CLIENT = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';

/** A client on the server's major, with a different minor and patch: compatible by the versioning policy. */
const SAME_MAJOR = { [CLIENT_VERSION_HEADER]: `${SERVER_MAJOR}.99.99` };
const OTHER_MAJOR = { [CLIENT_VERSION_HEADER]: `${SERVER_MAJOR + 1}.0.0` };

/** Stands in for requireDesktopUser, signing every request in as Jane. */
const asDesktopUser: RequestHandler = (_req, res, next) => {
  res.locals.desktopUser = { id: 7, displayName: 'Jane Doe' };
  next();
};

describe('clients router', () => {
  let register: SinonStub;
  let unregister: SinonStub;
  let isRemoved: SinonStub;
  let clearRemoval: SinonStub;
  let apply: SinonStub;
  let revoke: SinonStub;
  let app: Record<string, unknown>;

  /** Config with `redis.clientUrl` set to `clientUrl`, or unset. */
  const configWith = (clientUrl?: string) => ({
    getSection: () =>
      RedisConfigSchema.parse({
        url: 'redis://redis:6379',
        maxRetryDelayMs: 1,
        consumerName: 'c',
        keyPrefix: 'hub',
        clientUrl,
      }),
  });

  beforeEach(() => {
    register = stub().resolves();
    unregister = stub().resolves(true);
    isRemoved = stub().resolves(false);
    clearRemoval = stub().resolves();
    apply = stub().resolves();
    revoke = stub().resolves();
    app = {
      clients: { register, unregister, isRemoved, clearRemoval },
      clientCredentials: { apply, revoke },
      config: configWith('redis://homelab:6379'),
    };
  });

  const router = (requireDesktopUser: RequestHandler = asDesktopUser) =>
    createClientsRouter({ requireDesktopUser }) as unknown as RequestHandler;

  describe('PUT /:clientId', () => {
    const SIGN_IN = { ...SAME_MAJOR, [REGISTRATION_HEADER]: 'sign-in' };

    it(`should refuse an automatic registration of a removed client ${TestTypes.ORCHESTRATION}`, async () => {
      isRemoved.resolves(true);

      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });

      expect(result.status).to.equal(409);
      expect(result.body).to.deep.include({ details: { code: 'client_removed' } });
      assert.calledOnceWithExactly(isRemoved, CLIENT, 7);
      assert.notCalled(register);
      assert.notCalled(apply);
    });

    it(`should register a removed client that signs in again, and forget the removal ${TestTypes.ORCHESTRATION}`, async () => {
      isRemoved.resolves(true);

      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SIGN_IN });

      expect(result.status).to.equal(200);
      assert.calledOnce(register);
      assert.calledOnceWithExactly(clearRemoval, CLIENT, 7);
      assert.callOrder(register, clearRemoval, apply);
    });

    it(`should register the client and answer its fresh Redis credentials ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      const body = result.body as { redis: { url: string; username: string; password: string } };
      expect(result.status).to.equal(200);
      expect(body).to.deep.include({ clientId: CLIENT, user: { displayName: 'Jane Doe' } });
      expect(body.redis.url).to.equal('redis://homelab:6379');
      expect(body.redis.username).to.equal(`client-${CLIENT}`);
      expect(body.redis.password).to.have.length(43);
    });

    it(`should store the password's hash before creating the Redis user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      const { password } = (result.body as { redis: { password: string } }).redis;
      const hash = createHash('sha256').update(password).digest('hex');
      assert.calledOnceWithExactly(register, CLIENT, 7, hash, `${SERVER_MAJOR}.99.99`);
      assert.calledOnceWithExactly(apply, CLIENT, password);
      assert.callOrder(register, apply);
    });

    it(`should give a new password at every registration ${TestTypes.ORCHESTRATION}`, async () => {
      const first = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      const second = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      const pw = (r: typeof first) => (r.body as { redis: { password: string } }).redis.password;
      expect(pw(first)).to.not.equal(pw(second));
    });

    it(`should issue no credentials when no client Redis address is configured ${TestTypes.ORCHESTRATION}`, async () => {
      app.config = configWith(undefined);

      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });

      expect((result.body as { redis: unknown }).redis).to.equal(null);
      assert.calledOnceWithExactly(register, CLIENT, 7, null, `${SERVER_MAJOR}.99.99`);
      assert.notCalled(apply);
    });

    it(`should answer 503 when Redis will not create the user ${TestTypes.ORCHESTRATION}`, async () => {
      apply.rejects(new CredentialsError());

      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });

      expect(result.status).to.equal(503);
      expect((result.body as { message: string }).message).to.equal(
        'Redis credentials could not be issued',
      );
    });

    it(`should refuse a replay's id with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/replay-${CLIENT}`, {
        headers: SAME_MAJOR,
      });
      expect(result.status).to.equal(400);
      assert.notCalled(register);
    });

    it(`should accept a client on the server's major with another minor and patch ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      expect(result.status).to.equal(200);
    });

    it(`should store the version the client sent ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(router(), app, 'PUT', `/${CLIENT}`, {
        headers: { [CLIENT_VERSION_HEADER]: `${SERVER_MAJOR}.3.0` },
      });
      expect(register.firstCall.args[3]).to.equal(`${SERVER_MAJOR}.3.0`);
    });

    it(`should store no version when the client's is not a plain MAJOR.MINOR.PATCH ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, {
        headers: { [CLIENT_VERSION_HEADER]: `${SERVER_MAJOR}.3.0-rc.1` },
      });
      expect(result.status).to.equal(200);
      expect(register.firstCall.args[3]).to.equal(null);
    });

    it(`should refuse a client on another major with 409, no credentials and no registration ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, {
        headers: OTHER_MAJOR,
      });
      expect(result.status).to.equal(409);
      expect(result.body).to.deep.include({
        details: {
          code: 'version_mismatch',
          serverVersion: SERVER_VERSION,
          clientVersion: `${SERVER_MAJOR + 1}.0.0`,
        },
      });
      assert.notCalled(register);
      assert.notCalled(apply);
    });

    it(`should refuse a client that sends no version ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`);
      expect(result.status).to.equal(409);
      expect((result.body as { details: { clientVersion: null } }).details.clientVersion).to.equal(
        null,
      );
      assert.notCalled(register);
    });

    it(`should refuse an id that is not a UUID with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'PUT', '/sim-client', { headers: SAME_MAJOR });
      expect(result.status).to.equal(400);
    });

    it(`should answer 503 when the registry cannot write ${TestTypes.ORCHESTRATION}`, async () => {
      register.rejects(
        new ClientError('The client could not be registered: the database is unavailable'),
      );
      const result = await callRouter(router(), app, 'PUT', `/${CLIENT}`, { headers: SAME_MAJOR });
      expect(result.status).to.equal(503);
      expect((result.body as { message: string }).message).to.equal(
        'The client could not be registered: the database is unavailable',
      );
    });

    it(`should not register without a desktop user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), app, 'PUT', `/${CLIENT}`, {
        headers: SAME_MAJOR,
      });
      expect(result.status).to.equal(401);
      assert.notCalled(register);
    });
  });

  describe('DELETE /:clientId', () => {
    it(`should unregister the client for the signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'DELETE', `/${CLIENT}`);
      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(unregister, CLIENT, 7);
      assert.calledOnceWithExactly(revoke, CLIENT);
      assert.callOrder(unregister, revoke);
    });

    it(`should leave the Redis user alone when someone else asks ${TestTypes.ORCHESTRATION}`, async () => {
      unregister.resolves(false);

      await callRouter(router(), app, 'DELETE', `/${CLIENT}`);

      assert.notCalled(revoke);
    });

    it(`should refuse an id that is not a UUID with 400 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(), app, 'DELETE', '/legacy');
      expect(result.status).to.equal(400);
      assert.notCalled(unregister);
    });
  });
});
