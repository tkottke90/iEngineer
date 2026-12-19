import { expect } from 'chai';
import { Router, type RequestHandler } from 'express';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { RaceEvent, SessionState } from '@iracing-engineer/types';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { asUser, callRouter } from '../test/helpers/router-harness.js';
import { JANE } from '../test/helpers/session-access.js';
import {
  createRequireLive,
  liveSnapshot,
  requireAnalysedView,
  setupLiveViewers,
} from './live-viewers.js';

const PLAYER = { sessionKey: '77:0', carIdx: 3 };
const RIVAL = { sessionKey: '77:0', carIdx: 5 };

describe('live viewers setup', () => {
  let fixture: DashboardApp;

  beforeEach(() => {
    fixture = createDashboardApp();
    fixture.context.telemetry.setSessionKey('77:0');
    fixture.context.race.setSession({ sessionId: '77:0', playerCarIdx: 3 } as SessionState);
  });

  afterEach(() => restore());

  describe('liveSnapshot', () => {
    it(`should give the dashboard view ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await liveSnapshot(fixture.app, 'dashboard', RIVAL)).to.include.keys(
        'telemetry',
        'camera',
      );
    });

    it(`should give the race view with the viewer's car as hero ${TestTypes.ORCHESTRATION}`, async () => {
      fixture.context.race.updateCarState(5, { carIdx: 5, position: 2 });

      expect((await liveSnapshot(fixture.app, 'race', RIVAL)).hero).to.include({
        carIdx: 5,
        fuelLevel: null,
      });
    });

    it(`should give the view's recent events ${TestTypes.ORCHESTRATION}`, async () => {
      const events = [
        { type: 'hero:fuel_critical' },
        { type: 'session:flag_change' },
      ] as RaceEvent[];
      Object.assign(fixture.app, { raceEvents: { recent: stub().resolves(events) } });

      expect(await liveSnapshot(fixture.app, 'events', RIVAL)).to.deep.equal({
        sessionId: '77:0',
        events: [events[1]],
      });
    });

    it(`should give the Data Explorer's live feed the live session key ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await liveSnapshot(fixture.app, 'explore', RIVAL)).to.deep.equal({
        liveSessionKey: '77:0',
      });
    });
  });

  describe('createRequireLive and requireAnalysedView', () => {
    let viewFor: SinonStub;

    function router(...extra: RequestHandler[]): RequestHandler {
      const r = Router();
      r.get(
        '/x',
        asUser(JANE),
        createRequireLive(() => ({ viewFor })),
        ...extra,
        (_req, res) => void res.json(res.locals.view),
      );
      return r as unknown as RequestHandler;
    }

    beforeEach(() => {
      viewFor = stub().resolves(PLAYER);
    });

    it(`should pass the caller's view on ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await callRouter(router(), fixture.app as never, 'GET', '/x')).to.deep.equal({
        status: 200,
        body: PLAYER,
      });
    });

    it(`should answer 404 to a caller with no view ${TestTypes.ORCHESTRATION}`, async () => {
      viewFor.resolves(null);

      expect(await callRouter(router(), fixture.app as never, 'GET', '/x')).to.deep.equal({
        status: 404,
        body: { message: 'No live session' },
      });
    });

    it(`should let a view of an analysed car read its car data ${TestTypes.ORCHESTRATION}`, async () => {
      expect(
        (await callRouter(router(requireAnalysedView), fixture.app as never, 'GET', '/x')).status,
      ).to.equal(200);
    });

    it(`should answer 404 to a view of a car without analysis asking for car data ${TestTypes.ORCHESTRATION}`, async () => {
      viewFor.resolves(RIVAL);

      expect(
        await callRouter(router(requireAnalysedView), fixture.app as never, 'GET', '/x'),
      ).to.deep.equal({
        status: 404,
        body: { message: 'No telemetry from this car' },
      });
    });

    it(`should answer 404 to the field view asking for car data ${TestTypes.ORCHESTRATION}`, async () => {
      viewFor.resolves({ sessionKey: '77:0', carIdx: null });

      expect(
        (await callRouter(router(requireAnalysedView), fixture.app as never, 'GET', '/x')).status,
      ).to.equal(404);
    });
  });

  describe('setupLiveViewers', () => {
    let onTransition: SinonStub;
    let onFieldClientChange: SinonStub;

    beforeEach(() => {
      onTransition = stub();
      onFieldClientChange = stub();
      Object.assign(fixture.app, {
        config: { getSection: () => ({ keyPrefix: 'hub' }) },
        redis: { duplicate: stub().returns({ on: stub(), subscribe: stub() }) },
        sessions: { ...fixture.app.sessions, onTransition, onFieldClientChange },
        sessionMembership: { liveCarOf: stub() },
      });
    });

    it(`should attach app.liveViewers ${TestTypes.ORCHESTRATION}`, () => {
      expect(setupLiveViewers(fixture.app)).to.equal(fixture.app.liveViewers);
    });

    it(`should re-check every view after a session transition ${TestTypes.ORCHESTRATION}`, () => {
      const viewers = setupLiveViewers(fixture.app);
      const reconcileAll = stub(viewers, 'reconcileAll').resolves();

      onTransition.firstCall.args[0]({ started: '78:0', ended: '77:0' });

      assert.calledOnce(reconcileAll);
    });

    it(`should re-check every view when a session opens or closes ${TestTypes.ORCHESTRATION}`, () => {
      const onOpened = stub();
      const onClosed = stub();
      Object.assign(fixture.app.sessions, { onOpened, onClosed });
      const viewers = setupLiveViewers(fixture.app);
      const reconcileAll = stub(viewers, 'reconcileAll').resolves();

      onOpened.firstCall.args[0]();
      onClosed.firstCall.args[0]();

      assert.calledTwice(reconcileAll);
    });

    it(`should re-check every view when a session's field client changes ${TestTypes.ORCHESTRATION}`, () => {
      const viewers = setupLiveViewers(fixture.app);
      const reconcileAll = stub(viewers, 'reconcileAll').resolves();

      onFieldClientChange.firstCall.args[0]();

      assert.calledOnce(reconcileAll);
    });
  });
});
