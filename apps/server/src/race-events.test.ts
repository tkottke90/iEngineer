import { expect } from 'chai';
import { assert, restore, stub, type SinonStub } from 'sinon';
import type { RaceEvent, SessionState } from '@iracing-engineer/types';
import { TestTypes } from '../test/helpers/test-types.js';
import { createDashboardApp, type DashboardApp } from '../test/helpers/dashboard-app.js';
import { recentEvents, setupRaceEventsFeed } from './race-events.js';

const EVENT: RaceEvent = {
  type: 'competitor:status_change',
  sessionId: '77:0',
  sessionTime: 812.4,
  lapNumber: 3,
  lapDistPct: 0.42,
  payload: { carIdx: 22, from: 'racing', to: 'stopped' },
};
const HERO_EVENT: RaceEvent = { ...EVENT, type: 'hero:fuel_critical', payload: {} };
const PLAYER = { sessionKey: '77:0', carIdx: 3 };
const RIVAL = { sessionKey: '77:0', carIdx: 5 };

describe('setupRaceEventsFeed', () => {
  let fixture: DashboardApp;
  let onPublish: SinonStub;

  /** The listener the feed registered with the publisher. */
  const published = (event: RaceEvent) =>
    (onPublish.firstCall.args[0] as (e: RaceEvent) => void)(event);

  beforeEach(() => {
    fixture = createDashboardApp();
    fixture.context.race.setSession({ playerCarIdx: 3 } as SessionState);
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

  it(`should push each event to every view of its session as events:new ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.withArgs('events').returns([PLAYER, RIVAL]);
    setupRaceEventsFeed(fixture.app);

    published(EVENT);

    assert.calledWithExactly(fixture.channels.publish, 'events:77:0:3', {
      type: 'events:new',
      details: EVENT,
    });
    assert.calledWithExactly(fixture.channels.publish, 'events:77:0:5', {
      type: 'events:new',
      details: EVENT,
    });
  });

  it(`should push a hero event only to the player car's view ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.withArgs('events').returns([PLAYER, RIVAL]);
    setupRaceEventsFeed(fixture.app);

    published(HERO_EVENT);

    assert.calledOnceWithExactly(fixture.channels.publish, 'events:77:0:3', {
      type: 'events:new',
      details: HERO_EVENT,
    });
  });

  it(`should push a hero event that names its car to that car's view only ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.withArgs('events').returns([PLAYER, RIVAL]);
    setupRaceEventsFeed(fixture.app);
    const rivalHero = { ...HERO_EVENT, carIdx: 5 };

    published(rivalHero);

    assert.calledOnceWithExactly(fixture.channels.publish, 'events:77:0:5', {
      type: 'events:new',
      details: rivalHero,
    });
  });

  it(`should push nothing to views of another session ${TestTypes.ORCHESTRATION}`, () => {
    fixture.liveViewers.activeViews.returns([{ sessionKey: '78:0', carIdx: 3 }]);
    setupRaceEventsFeed(fixture.app);

    published(EVENT);

    assert.notCalled(fixture.channels.publish);
  });

  it(`should push nothing while no view has a subscriber ${TestTypes.ORCHESTRATION}`, () => {
    setupRaceEventsFeed(fixture.app);

    published(EVENT);

    assert.notCalled(fixture.channels.publish);
  });
});

describe('recentEvents', () => {
  let fixture: DashboardApp;
  let recent: SinonStub;

  beforeEach(() => {
    fixture = createDashboardApp();
    recent = stub().resolves([HERO_EVENT, EVENT]);
    Object.assign(fixture.app, { raceEvents: { recent } });
  });

  afterEach(() => restore());

  it(`should read the session's newest events from the ring ${TestTypes.EXTERNAL}`, async () => {
    fixture.context.race.setSession({ sessionId: '77:0', playerCarIdx: 3 } as SessionState);

    await recentEvents(fixture.app, PLAYER, 20);

    assert.calledOnceWithExactly(recent, '77:0', 20);
  });

  it(`should keep hero events for the player car's view ${TestTypes.EXTERNAL}`, async () => {
    fixture.context.race.setSession({ sessionId: '77:0', playerCarIdx: 3 } as SessionState);

    expect(await recentEvents(fixture.app, PLAYER)).to.deep.equal({
      sessionId: '77:0',
      events: [HERO_EVENT, EVENT],
    });
  });

  it(`should drop hero events for another car's view ${TestTypes.EXTERNAL}`, async () => {
    fixture.context.race.setSession({ sessionId: '77:0', playerCarIdx: 3 } as SessionState);

    expect((await recentEvents(fixture.app, RIVAL)).events).to.deep.equal([EVENT]);
  });

  it(`should answer no events without reading Redis when there is no session ${TestTypes.EXTERNAL}`, async () => {
    expect(await recentEvents(fixture.app, PLAYER)).to.deep.equal({ sessionId: null, events: [] });
    assert.notCalled(recent);
  });
});
