import { expect } from 'chai';
import { assert, match, restore, useFakeTimers, type SinonFakeTimers } from 'sinon';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { setupRace, type RaceFeed } from './race.js';

const NOW = 1_797_098_400_000;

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

  it(`should publish nothing while nobody is subscribed ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.notCalled(fixture.channels.publish);
  });

  it(`should ask only the race channel for its subscribers ${TestTypes.ORCHESTRATION}`, () => {
    fixture.emitChange('lap');

    assert.calledOnceWithExactly(fixture.channels.subscriberCount, 'race');
  });

  it(`should publish race:update with the race state to the race channel on a pipeline change ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.withArgs('race').returns(1);

    fixture.emitChange('lap');

    assert.calledOnceWithExactly(
      fixture.channels.publish,
      'race',
      match({ type: 'race:update', details: match({ field: match.object, signals: match.object }) }),
    );
  });

  it(`should publish at once on a pit stop ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.returns(1);

    feed.notify('pit_stop');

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
