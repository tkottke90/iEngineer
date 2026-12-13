import { expect } from 'chai';
import { assert, match, restore, useFakeTimers, type SinonFakeTimers } from 'sinon';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { currentDashboard, setupDashboard, type DashboardFeed } from './dashboard.js';

const NOW = 1_797_098_400_000;

describe('currentDashboard', () => {
  afterEach(() => {
    restore();
  });

  it(`should build the snapshot from the app's in-memory state ${TestTypes.ORCHESTRATION}`, () => {
    const { app } = createDashboardApp();
    app.telemetry.setConnection(true, NOW - 1_000);

    const d = currentDashboard(app, NOW);

    expect(d).to.deep.include({ generatedAt: NOW, strategy: null });
    expect(d.connection).to.include({ redis: true, iracing: true });
  });

  it(`should ask the strategy for its snapshot at the same time ${TestTypes.ORCHESTRATION}`, () => {
    const { app } = createDashboardApp();

    currentDashboard(app, NOW);

    assert.calledOnceWithExactly(app.pipeline.strategy.snapshot as never, NOW);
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

  it(`should publish nothing while nobody is subscribed ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.channels.publish);
  });

  it(`should not build a snapshot while nobody is subscribed ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.app.pipeline.strategy.snapshot as never);
  });

  it(`should publish dashboard:update to the dashboard channel on a pipeline change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.withArgs('dashboard').returns(1);

    fixture.emitChange('lap');

    assert.calledOnceWithExactly(
      fixture.channels.publish,
      'dashboard',
      match({ type: 'dashboard:update', details: match({ generatedAt: NOW }) }),
    );
  });

  it(`should publish at once on a camera change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.returns(1);

    feed.notify('camera');

    assert.calledOnce(fixture.channels.publish);
  });

  it(`should coalesce live changes to one push per 200 ms ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.returns(1);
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
    fixture.channels.subscriberCount.returns(1);

    clock.tick(1_000);

    assert.calledOnce(fixture.channels.publish);
  });

  it(`should stop the heartbeat when stopped ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.returns(1);

    feed.stop();
    clock.tick(5_000);

    assert.notCalled(fixture.channels.publish);
  });
});
