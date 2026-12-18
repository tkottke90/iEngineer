import { expect } from 'chai';
import type { CarState, HeroState, RaceState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { createDashboardApp } from '../../test/helpers/dashboard-app.js';
import {
  CAR_DATA_NULLS,
  dashboardView,
  eventVisible,
  playerCarOf,
  raceView,
  roomOf,
  sameView,
  viewKey,
} from './live-view.utils.js';
import type { DashboardInputs } from './dashboard.utils.js';

const KEY = '77:0';
const PLAYER = { sessionKey: KEY, carIdx: 3 };
const RIVAL = { sessionKey: KEY, carIdx: 5 };
const FIELD = { sessionKey: KEY, carIdx: null };

const car = (carIdx: number, over: Partial<CarState> = {}): CarState =>
  ({ carIdx, position: carIdx, classPosition: carIdx, lapDistPct: 0.5, onPitRoad: false, ...over }) as CarState;
const HERO = { ...car(3), fuelLevel: 31, throttle: 0.8, brake: 0 } as HeroState;

function race(): RaceState {
  return {
    session: { playerCarIdx: 3 },
    field: { 3: car(3), 5: car(5, { position: 2, classPosition: 1 }) },
    hero: HERO,
    signals: {},
  } as unknown as RaceState;
}

describe('live view keys', () => {
  it(`should key a view by session and car ${TestTypes.UNIT}`, () => {
    expect(viewKey(RIVAL)).to.equal('77:0:5');
  });

  it(`should key a view without a car as field ${TestTypes.UNIT}`, () => {
    expect(viewKey(FIELD)).to.equal('77:0:field');
  });

  it(`should name a feed's room after the view ${TestTypes.UNIT}`, () => {
    expect(roomOf('dashboard', RIVAL)).to.equal('dashboard:77:0:5');
  });

  it(`should name the explorer's room after the session only ${TestTypes.UNIT}`, () => {
    expect(roomOf('explorer', RIVAL)).to.equal('explorer:77:0');
  });

  it(`should name the Data Explorer's live room after the session only ${TestTypes.UNIT}`, () => {
    expect(roomOf('explore', RIVAL)).to.equal('explore:77:0');
  });

  it(`should treat two views of the same car as the same ${TestTypes.UNIT}`, () => {
    expect(sameView({ ...RIVAL }, { ...RIVAL })).to.equal(true);
  });

  it(`should treat views of different cars as different ${TestTypes.UNIT}`, () => {
    expect(sameView(PLAYER, RIVAL)).to.equal(false);
  });

  it(`should treat a parked socket and a view as different ${TestTypes.UNIT}`, () => {
    expect(sameView(null, FIELD)).to.equal(false);
  });
});

describe('playerCarOf', () => {
  it(`should take the player car from the session info first ${TestTypes.UNIT}`, () => {
    expect(playerCarOf({ player_car_idx: 4 }, race())).to.equal(4);
  });

  it(`should fall back to the race state's player car ${TestTypes.UNIT}`, () => {
    expect(playerCarOf(null, race())).to.equal(3);
  });

  it(`should answer null with neither ${TestTypes.UNIT}`, () => {
    expect(playerCarOf(undefined, { session: null } as unknown as RaceState)).to.equal(null);
  });
});

describe('raceView', () => {
  /** Car 3 and car 7 are analysed: each has its own client. */
  const analysed = (hero: HeroState, pitWindowOpen = false) => ({ hero, pitWindowOpen });
  const OTHER = { ...car(7), fuelLevel: 12 } as HeroState;

  it(`should give an analysed car's view its own hero with car data ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), PLAYER, analysed(HERO)).hero).to.equal(HERO);
  });

  it(`should give a second analysed car's view its own hero ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), { sessionKey: KEY, carIdx: 7 }, analysed(OTHER)).hero).to.equal(OTHER);
  });

  it(`should give an analysed car's view its own pit window ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), PLAYER, analysed(HERO, true)).signals.pitWindowOpen).to.equal(true);
  });

  it(`should give a car without analysis that car as the hero, without car data ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), RIVAL, null).hero).to.deep.equal({ ...car(5, { position: 2, classPosition: 1 }), ...CAR_DATA_NULLS });
  });

  it(`should null every car-data field for a car without analysis ${TestTypes.UNIT}`, () => {
    const hero = raceView(race(), RIVAL, null).hero!;
    expect(Object.keys(CAR_DATA_NULLS).map((k) => hero[k as keyof HeroState])).to.deep.equal(
      Object.keys(CAR_DATA_NULLS).map(() => null),
    );
  });

  it(`should close the pit window for a car without analysis ${TestTypes.UNIT}`, () => {
    const snapshot = { ...race(), signals: { pitWindowOpen: true } } as unknown as RaceState;
    expect(raceView(snapshot, RIVAL, null).signals.pitWindowOpen).to.equal(false);
  });

  it(`should give the field view no hero ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), FIELD, null).hero).to.equal(null);
  });

  it(`should give no hero for a car missing from the field ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), { sessionKey: KEY, carIdx: 9 }, null).hero).to.equal(null);
  });

  it(`should leave the live snapshot untouched ${TestTypes.UNIT}`, () => {
    const snapshot = race();
    raceView(snapshot, RIVAL, null);
    expect(snapshot.hero).to.equal(HERO);
  });

  it(`should keep the field and session for every view ${TestTypes.UNIT}`, () => {
    const snapshot = race();
    expect(raceView(snapshot, FIELD, null)).to.include({ field: snapshot.field, session: snapshot.session });
  });
});

describe('dashboardView', () => {
  function inputs(): DashboardInputs {
    const { app, context } = createDashboardApp();
    return {
      now: 1_000,
      telemetry: context.telemetry,
      clients: app.sessions.clients,
      race: race(),
      strategy: { fuel: {} } as never,
      presences: [],
      lastCommand: null,
      redisReady: true,
      persistence: null,
    };
  }

  it(`should keep the strategy for an analysed car's view ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), RIVAL, true).strategy).to.not.equal(null);
  });

  it(`should drop the strategy for the view of a car without analysis ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), RIVAL, false).strategy).to.equal(null);
  });

  it(`should give the view of a car without analysis its field data and no car data ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), RIVAL, false).telemetry).to.include({
      position: 2,
      classPosition: 1,
      lapDistPct: 0.5,
      onPitRoad: false,
      fuelLevel: null,
      throttle: null,
      speedKph: null,
    });
  });

  it(`should give the field view no car's data ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), FIELD, false).telemetry).to.include({ position: null, lapDistPct: null, fuelLevel: null });
  });

  it(`should keep the stream ages for every view ${TestTypes.UNIT}`, () => {
    const i = inputs();
    expect(dashboardView(i, FIELD, false).telemetry.stale).to.equal(dashboardView(i, PLAYER, true).telemetry.stale);
  });
});

describe('eventVisible', () => {
  it(`should show a field event to every view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'competitor:pit_entry', carIdx: 5 }, PLAYER, 3)).to.equal(true);
  });

  it(`should show a hero event to its own car's view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical', carIdx: 5 }, RIVAL, 3)).to.equal(true);
  });

  it(`should hide a hero event from another car's view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical', carIdx: 5 }, PLAYER, 3)).to.equal(false);
  });

  it(`should hide a hero event from the field view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical', carIdx: 5 }, FIELD, 3)).to.equal(false);
  });

  it(`should take an event that names no car as the player car's ${TestTypes.UNIT}`, () => {
    expect([
      eventVisible({ type: 'hero:fuel_critical' }, PLAYER, 3),
      eventVisible({ type: 'hero:fuel_critical' }, RIVAL, 3),
    ]).to.deep.equal([true, false]);
  });
});
