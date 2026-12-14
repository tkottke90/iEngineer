import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { RaceEvent } from '@iracing-engineer/types';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { setupRaceEventsFeed } from './race-events.js';

const EVENT: RaceEvent = {
  type: 'competitor:status_change',
  sessionId: '77:0',
  sessionTime: 812.4,
  lapNumber: 3,
  lapDistPct: 0.42,
  payload: { carIdx: 22, from: 'racing', to: 'stopped' },
};

describe('setupRaceEventsFeed', () => {
  let fixture: DashboardApp;
  let onPublish: SinonStub;

  /** The listener the feed registered with the publisher. */
  const published = (event: RaceEvent) => (onPublish.firstCall.args[0] as (e: RaceEvent) => void)(event);

  beforeEach(() => {
    fixture = createDashboardApp();
    onPublish = stub().returns(() => {});
    Object.assign(fixture.app, { raceEvents: { onPublish } });
  });

  afterEach(() => {
    restore();
  });

  it(`should listen to the publisher ${TestTypes.ORCHESTRATION}`, () => {
    setupRaceEventsFeed(fixture.app);

    assert.calledOnce(onPublish);
  });

  it(`should return the publisher's remover ${TestTypes.ORCHESTRATION}`, () => {
    const remove = (): void => {};
    onPublish.returns(remove);

    expect(setupRaceEventsFeed(fixture.app)).to.equal(remove);
  });

  it(`should push each event to the events channel as events:new ${TestTypes.ORCHESTRATION}`, () => {
    fixture.channels.subscriberCount.withArgs('events').returns(1);
    setupRaceEventsFeed(fixture.app);

    published(EVENT);

    assert.calledOnceWithExactly(fixture.channels.publish, 'events', { type: 'events:new', details: EVENT });
  });

  it(`should push nothing while nobody is subscribed ${TestTypes.ORCHESTRATION}`, () => {
    setupRaceEventsFeed(fixture.app);

    published(EVENT);

    assert.notCalled(fixture.channels.publish);
  });
});
