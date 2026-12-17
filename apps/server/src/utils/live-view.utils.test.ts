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
  it(`should keep the hero's car data for the player car's view ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), PLAYER, 3).hero).to.equal(HERO);
  });

  it(`should give another car's view that car as the hero ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), RIVAL, 3).hero).to.deep.equal({ ...car(5, { position: 2, classPosition: 1 }), ...CAR_DATA_NULLS });
  });

  it(`should null every car-data field for another car ${TestTypes.UNIT}`, () => {
    const hero = raceView(race(), RIVAL, 3).hero!;
    expect(Object.keys(CAR_DATA_NULLS).map((k) => hero[k as keyof HeroState])).to.deep.equal(
      Object.keys(CAR_DATA_NULLS).map(() => null),
    );
  });

  it(`should give the field view no hero ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), FIELD, 3).hero).to.equal(null);
  });

  it(`should give no hero for a car missing from the field ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), { sessionKey: KEY, carIdx: 9 }, 3).hero).to.equal(null);
  });

  it(`should give no hero when the player car is unknown ${TestTypes.UNIT}`, () => {
    expect(raceView(race(), { sessionKey: KEY, carIdx: 9 }, null).hero).to.equal(null);
  });

  it(`should leave the live snapshot untouched ${TestTypes.UNIT}`, () => {
    const snapshot = race();
    raceView(snapshot, RIVAL, 3);
    expect(snapshot.hero).to.equal(HERO);
  });

  it(`should keep the field and session for every view ${TestTypes.UNIT}`, () => {
    const snapshot = race();
    expect(raceView(snapshot, FIELD, 3)).to.include({ field: snapshot.field, session: snapshot.session });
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

  it(`should keep the strategy for the player car's view ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), PLAYER, 3).strategy).to.not.equal(null);
  });

  it(`should drop the strategy for another car's view ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), RIVAL, 3).strategy).to.equal(null);
  });

  it(`should give another car's view its field data and no car data ${TestTypes.UNIT}`, () => {
    expect(dashboardView(inputs(), RIVAL, 3).telemetry).to.include({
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
    expect(dashboardView(inputs(), FIELD, 3).telemetry).to.include({ position: null, lapDistPct: null, fuelLevel: null });
  });

  it(`should keep the stream ages for every view ${TestTypes.UNIT}`, () => {
    const i = inputs();
    expect(dashboardView(i, FIELD, 3).telemetry.stale).to.equal(dashboardView(i, PLAYER, 3).telemetry.stale);
  });
});

describe('eventVisible', () => {
  it(`should show a field event to every view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'competitor:pit_entry' }, RIVAL, 3)).to.equal(true);
  });

  it(`should show a hero event to the player car's view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical' }, PLAYER, 3)).to.equal(true);
  });

  it(`should hide a hero event from another car's view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical' }, RIVAL, 3)).to.equal(false);
  });

  it(`should hide a hero event from the field view ${TestTypes.UNIT}`, () => {
    expect(eventVisible({ type: 'hero:fuel_critical' }, FIELD, 3)).to.equal(false);
  });
});
