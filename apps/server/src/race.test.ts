import { expect } from 'chai';
import { assert, match, restore, useFakeTimers, type SinonFakeTimers } from 'sinon';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { setupRace, type RaceFeed } from './race.js';

const NOW = 1_797_098_400_000;
const PLAYER = { sessionKey: '77:0', carIdx: 3 };
const FIELD = { sessionKey: '77:0', carIdx: null };

describe('setupRace', () => {
  let clock: SinonFakeTimers;
  let fixture: DashboardApp;
  let feed: RaceFeed;

  beforeEach(() => {
    clock = useFakeTimers({ now: NOW });
    fixture = createDashboardApp();
    feed = setupRace(fixture.app);
  });

  afterEach(() => {
    feed.stop();
    clock.restore();
    restore();
  });

  it(`should attach the feed as app.raceFeed ${TestTypes.ORCHESTRATION}`, () => {
    expect(fixture.app.raceFeed).to.equal(feed);
  });

  it(`should publish nothing while no view has a subscriber ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.channels.publish);
  });

  it(`should ask only for the race feed's views ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.calledOnceWithExactly(fixture.liveViewers.activeViews, 'race');
  });

  it(`should publish race:update to each view's room on a pipeline change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.withArgs('race').returns([PLAYER, FIELD]);

    fixture.emitChange('lap');

    assert.calledTwice(fixture.channels.publish);
    assert.calledWith(
      fixture.channels.publish,
      'race:77:0:3',
      match({
        type: 'race:update',
        details: match({ field: match.object, signals: match.object }),
      }),
    );
    assert.calledWith(
      fixture.channels.publish,
      'race:77:0:field',
      match({ details: match({ hero: null }) }),
    );
  });

  it(`should publish at once on a pit stop ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([PLAYER]);

    feed.notify('pit_stop');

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
