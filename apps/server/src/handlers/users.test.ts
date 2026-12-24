import { expect } from 'chai';
import { assert, stub, type SinonStub } from 'sinon';
import type { RequestHandler } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { asUser, callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { DEFAULT_PREFERENCES } from '@iracing-engineer/types';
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
  chosenName: null as string | null,
  preferences: {} as unknown,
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

  it(`should list a user by the name they chose ${TestTypes.ORCHESTRATION}`, async () => {
    findAll.resolves([{ ...row(1, 'Ana'), chosenName: 'Zed' }, row(2, 'Ben')]);

    const result = await callRouter(router(), app, 'GET', '/');

    expect((result.body as { users: unknown[] }).users).to.deep.equal([
      { id: 2, displayName: 'Ben' },
      { id: 1, displayName: 'Zed' },
    ]);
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

  describe("the caller's iRacing account", () => {
    const ME = { id: 7, displayName: 'Jane Doe', signInName: 'Jane Doe', groups: [] };
    let acceptIracing: SinonStub;
    let unlinkIracing: SinonStub;
    let dismissIracing: SinonStub;
    let iracingApp: Record<string, unknown>;

    const linked = { ...row(7, 'Jane Doe'), iracing_id: '2000', iracingName: 'John Smith' };

    let onIracingChange: SinonStub;
    let forgetIracing: SinonStub;

    beforeEach(() => {
      acceptIracing = stub().resolves({ user: linked, before: null, displaced: null });
      unlinkIracing = stub().resolves({ user: row(7, 'Jane Doe'), before: '2000' });
      dismissIracing = stub().resolves({ ...row(7, 'Jane Doe'), iracing_id: '1000' });
      onIracingChange = stub().resolves();
      forgetIracing = stub();
      iracingApp = {
        dao: { users: { acceptIracing, unlinkIracing, dismissIracing } },
        sessionMembership: { onIracingChange, forgetIracing },
      };
    });

    const mine = () => router(asUser(ME));

    it(`should accept the pending account and answer the updated user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), iracingApp, 'POST', '/me/iracing/accept');
      expect(result).to.deep.equal({
        status: 200,
        body: {
          ...ME,
          iracingId: '2000',
          iracingName: 'John Smith',
          iracingPending: null,
          preferences: DEFAULT_PREFERENCES,
        },
      });
      assert.calledOnceWithExactly(acceptIracing, 7);
    });

    it(`should let the live session follow the account the user took ${TestTypes.ORCHESTRATION}`, async () => {
      acceptIracing.resolves({
        user: linked,
        before: '1000',
        displaced: { userId: 9, iracingId: '2000' },
      });

      await callRouter(mine(), iracingApp, 'POST', '/me/iracing/accept');

      assert.calledWithExactly(onIracingChange.firstCall, 7, '1000', '2000');
      assert.calledWithExactly(onIracingChange.secondCall, 9, '2000', null);
    });

    it(`should stop new sessions binding a cleared account, keeping the live one ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(mine(), iracingApp, 'DELETE', '/me/iracing');

      assert.calledOnceWithExactly(forgetIracing, 7, '2000');
      assert.notCalled(onIracingChange);
    });

    it(`should answer 409 when nothing is pending ${TestTypes.ORCHESTRATION}`, async () => {
      acceptIracing.resolves(null);
      const result = await callRouter(mine(), iracingApp, 'POST', '/me/iracing/accept');
      expect(result.status).to.equal(409);
      expect((result.body as { message: string }).message).to.equal(
        'There is no iRacing account waiting to be linked',
      );
    });

    it(`should unlink the account ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), iracingApp, 'DELETE', '/me/iracing');
      expect(result.status).to.equal(200);
      expect((result.body as { iracingId: unknown }).iracingId).to.equal(null);
      assert.calledOnceWithExactly(unlinkIracing, 7);
    });

    it(`should dismiss the pending sighting ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), iracingApp, 'DELETE', '/me/iracing/pending');
      expect(result.status).to.equal(200);
      expect((result.body as { iracingId: unknown }).iracingId).to.equal('1000');
      assert.calledOnceWithExactly(dismissIracing, 7);
    });

    it(`should answer 404 when the caller's record is gone ${TestTypes.ORCHESTRATION}`, async () => {
      unlinkIracing.resolves(null);
      const result = await callRouter(mine(), iracingApp, 'DELETE', '/me/iracing');
      expect(result.status).to.equal(404);
    });

    it(`should change nothing without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), iracingApp, 'POST', '/me/iracing/accept');
      expect(result.status).to.equal(401);
      assert.notCalled(acceptIracing);
    });
  });

  describe("the caller's name and preferences", () => {
    const ME = { id: 7, displayName: 'Jane Doe', signInName: 'Jane Doe', groups: [] };
    let setChosenName: SinonStub;
    let updatePreferences: SinonStub;
    let renameUser: SinonStub;
    let accountApp: Record<string, unknown>;
    const mine = () => router(asUser(ME));

    beforeEach(() => {
      setChosenName = stub().resolves({ ...row(7, 'Jane Doe'), chosenName: 'Speedy J' });
      updatePreferences = stub().resolves({
        ...row(7, 'Jane Doe'),
        preferences: { streaming: { enabled: false } },
      });
      renameUser = stub();
      accountApp = {
        dao: { users: { setChosenName, updatePreferences } },
        overlays: { renameUser },
      };
    });

    it(`should set the chosen name, trimmed, and answer it as the display name ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', {
        body: { displayName: '  Speedy J ' },
      });

      expect(result.status).to.equal(200);
      expect(result.body).to.deep.include({ displayName: 'Speedy J', signInName: 'Jane Doe' });
      assert.calledOnceWithExactly(setChosenName, 7, 'Speedy J');
    });

    it(`should tell the overlays the name others now see ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(mine(), accountApp, 'PATCH', '/me', { body: { displayName: 'Speedy J' } });

      assert.calledOnceWithExactly(renameUser, 7, 'Speedy J');
    });

    it(`should clear the chosen name, going back to the sign-in name ${TestTypes.ORCHESTRATION}`, async () => {
      setChosenName.resolves(row(7, 'Name At Signup'));

      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', {
        body: { displayName: null },
      });

      expect(result.body).to.deep.include({ displayName: 'Jane Doe' });
      assert.calledOnceWithExactly(setChosenName, 7, null);
      assert.calledOnceWithExactly(renameUser, 7, 'Name At Signup');
    });

    it(`should refuse a name of spaces only ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', {
        body: { displayName: '   ' },
      });

      expect(result.status).to.equal(400);
      expect((result.body as { message: string }).message).to.equal(
        'displayName: A name needs at least one character',
      );
      assert.notCalled(setChosenName);
    });

    it(`should refuse a name over 64 characters ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', {
        body: { displayName: 'x'.repeat(65) },
      });

      expect(result.status).to.equal(400);
      assert.notCalled(setChosenName);
    });

    it(`should refuse a name with a control character ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', {
        body: { displayName: 'Jane\u0007' },
      });

      expect(result.status).to.equal(400);
      expect((result.body as { message: string }).message).to.equal(
        'displayName: A name cannot hold control characters',
      );
    });

    it(`should refuse a body without a name ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me', { body: {} });

      expect(result.status).to.equal(400);
    });

    it(`should merge a preferences patch and answer every preference ${TestTypes.ORCHESTRATION}`, async () => {
      const patch = { streaming: { enabled: false } };

      const result = await callRouter(mine(), accountApp, 'PATCH', '/me/preferences', {
        body: patch,
      });

      expect(result.status).to.equal(200);
      expect((result.body as { preferences: unknown }).preferences).to.deep.equal({
        ...DEFAULT_PREFERENCES,
        streaming: { enabled: false, url: null },
      });
      assert.calledOnceWithExactly(updatePreferences, 7, patch);
    });

    it(`should refuse an invalid preference, naming its path ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me/preferences', {
        body: { streaming: { url: 'ftp://stream.lan/live' } },
      });

      expect(result.status).to.equal(400);
      expect((result.body as { message: string }).message).to.equal(
        'streaming.url: Must be an http or https URL',
      );
      assert.notCalled(updatePreferences);
    });

    it(`should refuse an unknown preference ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), accountApp, 'PATCH', '/me/preferences', {
        body: { theme: 'dark' },
      });

      expect(result.status).to.equal(400);
      assert.notCalled(updatePreferences);
    });

    it(`should answer 404 when the caller's record is gone ${TestTypes.ORCHESTRATION}`, async () => {
      updatePreferences.resolves(null);

      const result = await callRouter(mine(), accountApp, 'PATCH', '/me/preferences', { body: {} });

      expect(result.status).to.equal(404);
    });

    it(`should change nothing without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), accountApp, 'PATCH', '/me', {
        body: { displayName: 'X' },
      });

      expect(result.status).to.equal(401);
      assert.notCalled(setChosenName);
    });
  });

  describe("the caller's desktop clients", () => {
    const ME = { id: 7, displayName: 'Jane Doe', signInName: 'Jane Doe', groups: [] };
    const RIG = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
    const OLD = '7a2d3e5f-9b8c-4d4e-8f3a-2b3c4d5e6f70';
    const mine = () => router(asUser(ME));
    let findByUser: SinonStub;
    let unregister: SinonStub;
    let revoke: SinonStub;
    let clientsApp: Record<string, unknown>;

    beforeEach(() => {
      findByUser = stub().resolves([
        {
          clientId: RIG,
          userId: 7,
          registeredAt: new Date('2026-12-12T10:00:00.000Z'),
          lastSeenAt: new Date('2026-12-18T21:00:00.000Z'),
          redisPasswordHash: 'h',
          clientVersion: '1.3.0',
        },
        {
          clientId: OLD,
          userId: 7,
          registeredAt: new Date('2026-11-03T10:00:00.000Z'),
          lastSeenAt: null,
          redisPasswordHash: null,
          clientVersion: null,
        },
      ]);
      unregister = stub().resolves(true);
      revoke = stub().resolves();
      clientsApp = {
        dao: { clients: { findByUser } },
        camera: { getPresences: () => [{ clientId: RIG }, { clientId: 'someone-elses' }] },
        clients: { unregister },
        clientCredentials: { revoke },
      };
    });

    it(`should list the caller's clients with whether each is connected ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), clientsApp, 'GET', '/me/clients');

      expect(result).to.deep.equal({
        status: 200,
        body: {
          clients: [
            {
              clientId: RIG,
              registeredAt: new Date('2026-12-12T10:00:00.000Z'),
              lastSeenAt: new Date('2026-12-18T21:00:00.000Z'),
              connected: true,
              clientVersion: '1.3.0',
            },
            {
              clientId: OLD,
              registeredAt: new Date('2026-11-03T10:00:00.000Z'),
              lastSeenAt: null,
              connected: false,
              clientVersion: null,
            },
          ],
        },
      });
      assert.calledOnceWithExactly(findByUser, 7);
    });

    it(`should unregister the client and revoke its Redis user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), clientsApp, 'DELETE', `/me/clients/${RIG}`);

      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(unregister, RIG, 7);
      assert.calledOnceWithExactly(revoke, RIG);
      assert.callOrder(unregister, revoke);
    });

    it(`should answer 404 and revoke nothing for a client the caller does not own ${TestTypes.ORCHESTRATION}`, async () => {
      unregister.resolves(false);

      const result = await callRouter(mine(), clientsApp, 'DELETE', `/me/clients/${RIG}`);

      expect(result.status).to.equal(404);
      assert.notCalled(revoke);
    });

    it(`should answer 400 for a client id that is not a UUID ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(mine(), clientsApp, 'DELETE', '/me/clients/not-a-uuid');

      expect(result.status).to.equal(400);
      assert.notCalled(unregister);
    });

    it(`should list nothing without a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(router(refuseUser), clientsApp, 'GET', '/me/clients');

      expect(result.status).to.equal(401);
      assert.notCalled(findByUser);
    });
  });
});
