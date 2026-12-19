import { expect } from 'chai';
import { assert, match, restore, useFakeTimers, type SinonFakeTimers, type SinonStub } from 'sinon';
import type { SessionState, StrategySnapshot } from '@iracing-engineer/types';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { currentDashboard, setupDashboard, type DashboardFeed } from './dashboard.js';

const NOW = 1_797_098_400_000;
const PLAYER = { sessionKey: '77:0', carIdx: 3 };
const RIVAL = { sessionKey: '77:0', carIdx: 5 };
const STRATEGY = { fuel: {} } as unknown as StrategySnapshot;

describe('currentDashboard', () => {
  afterEach(() => {
    restore();
  });

  it(`should build the snapshot from the app's in-memory state ${TestTypes.ORCHESTRATION}`, () => {
    const { app, context } = createDashboardApp();
    context.telemetry.setConnection(true, NOW - 1_000);

    const d = currentDashboard(app, PLAYER, NOW);

    expect(d).to.deep.include({ generatedAt: NOW, strategy: null });
    expect(d.connection).to.include({ redis: true, iracing: true });
  });

  it(`should ask the strategy for its snapshot at the same time ${TestTypes.ORCHESTRATION}`, () => {
    const { app, context } = createDashboardApp();
    context.analysed = [PLAYER.carIdx];

    currentDashboard(app, PLAYER, NOW);

    assert.calledOnceWithExactly(context.analysis.strategy.snapshot as never, NOW);
  });

  it(`should keep the strategy for a view of the player car ${TestTypes.ORCHESTRATION}`, () => {
    const { app, context } = createDashboardApp();
    (context.analysis.strategy.snapshot as never as { returns: (v: unknown) => void }).returns(
      STRATEGY,
    );
    context.race.setSession({ playerCarIdx: 3 } as SessionState);

    expect(currentDashboard(app, PLAYER, NOW).strategy).to.equal(STRATEGY);
  });

  it(`should drop the strategy for a view of another car ${TestTypes.ORCHESTRATION}`, () => {
    const { app, context } = createDashboardApp();
    (context.analysis.strategy.snapshot as never as { returns: (v: unknown) => void }).returns(
      STRATEGY,
    );
    context.race.setSession({ playerCarIdx: 3 } as SessionState);

    expect(currentDashboard(app, RIVAL, NOW).strategy).to.equal(null);
  });
  it(`should keep the strategy for a view of another analysed car ${TestTypes.ORCHESTRATION}`, () => {
    const { app, context } = createDashboardApp();
    (context.analysis.strategy.snapshot as never as { returns: (v: unknown) => void }).returns(
      STRATEGY,
    );
    context.race.setSession({ playerCarIdx: 3 } as SessionState);
    context.analysed = [3, 5];

    expect(currentDashboard(app, RIVAL, NOW).strategy).to.equal(STRATEGY);
  });

  it(`should list only the viewed car's clients and their last command ${TestTypes.ORCHESTRATION}`, () => {
    const { app } = createDashboardApp();
    const stubbed = app as unknown as {
      camera: { getPresences: SinonStub; lastCommandOf: SinonStub };
      sessionMembership: { clientsIn: SinonStub };
    };
    stubbed.camera.getPresences.returns([
      { clientId: 'c1', platform: 'windows', cameraSupported: true, cameraEnabled: true },
      { clientId: 'c2', platform: 'windows', cameraSupported: true, cameraEnabled: true },
    ]);
    stubbed.sessionMembership.clientsIn.withArgs('77:0', 5).returns(['c2']);

    const d = currentDashboard(app, RIVAL, NOW);

    expect(d.connection.clients.map((c) => c.clientId)).to.deep.equal(['c2']);
    assert.calledOnceWithExactly(stubbed.camera.lastCommandOf, ['c2']);
  });
});

describe('setupDashboard', () => {
  let clock: SinonFakeTimers;
  let fixture: DashboardApp;
  let feed: DashboardFeed;

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW });
    fixture = createDashboardApp();
    feed = setupDashboard(fixture.app);
  });

  afterEach(() => {
    feed.stop();
    clock.restore();
    restore();
  });

  it(`should attach the feed as app.dashboard ${TestTypes.ORCHESTRATION}`, () => {
    expect(fixture.app.dashboard).to.equal(feed);
  });

  it(`should publish nothing while no view has a subscriber ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.channels.publish);
  });

  it(`should not build a snapshot while no view has a subscriber ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.context.analysis.strategy.snapshot as never);
  });

  it(`should publish dashboard:update to each view's room on a pipeline change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.withArgs('dashboard').returns([PLAYER, RIVAL]);

    fixture.emitChange('lap');

    assert.calledTwice(fixture.channels.publish);
    assert.calledWith(
      fixture.channels.publish,
      'dashboard:77:0:3',
      match({ type: 'dashboard:update', details: match({ generatedAt: NOW }) }),
    );
    assert.calledWith(
      fixture.channels.publish,
      'dashboard:77:0:5',
      match({ type: 'dashboard:update' }),
    );
  });

  it(`should log a view that fails to build and still publish the others ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER, RIVAL]);
    fixture.channels.publish.onFirstCall().throws(new Error('boom'));

    fixture.emitChange('lap');

    assert.calledTwice(fixture.channels.publish);
    assert.calledOnce(fixture.logger.warn);
  });

  it(`should publish at once on a camera change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER]);

    feed.notify('camera');

    assert.calledOnce(fixture.channels.publish);
  });

  it(`should coalesce live changes to one push per 200 ms ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER]);
    feed.notify('lap');
    fixture.channels.publish.resetHistory();

    for (let i = 0; i < 10; i++) fixture.emitChange('live');
    clock.tick(199);
    const beforeInterval = fixture.channels.publish.callCount;
    clock.tick(1);

    expect(beforeInterval).to.equal(0);
    assert.calledOnce(fixture.channels.publish);
  });

  it(`should push a heartbeat when nothing changes for a second ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER]);

    clock.tick(1_000);

    assert.calledOnce(fixture.channels.publish);
  });

  it(`should stop the heartbeat when stopped ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER]);

    feed.stop();
    clock.tick(5_000);

    assert.notCalled(fixture.channels.publish);
  });
});
