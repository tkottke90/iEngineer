import { expect } from 'chai';
import type { HeroState, SessionState } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { RaceState } from './race-state.js';

function session(overrides: Partial<SessionState> = {}): SessionState {
  return {
    sessionId: '555:0',
    trackName: 'Watkins Glen Boot',
    trackLengthMeters: 0,
    sessionType: 'Race',
    sessionPhase: 'PreSession',
    lapsTotal: null,
    lapsRemaining: null,
    timeRemaining: null,
    flags: 0,
    weather: { tempCelsius: 0, humidity: 0, windSpeedMs: 0, skies: 'Clear' },
    sessionStartWallClock: 1719619200000,
    playerCarIdx: 3,
    ...overrides,
  };
}

describe('RaceState', () => {
  let race: RaceState;

  beforeEach(() => {
    race = new RaceState();
  });

  describe('getSnapshot', () => {
    it(`should start with no session, an empty field, no hero and closed signals ${TestTypes.UNIT}`, () => {
      expect(race.getSnapshot()).to.deep.equal({
        session: null,
        field: {},
        hero: null,
        signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
      });
    });

    it(`should return the live state object rather than a copy ${TestTypes.UNIT}`, () => {
      const before = race.getSnapshot();

      race.setSession(session());

      expect(before.session.sessionId).to.equal('555:0');
      expect(race.getSnapshot()).to.equal(before);
    });

    it(`should keep each instance's state separate ${TestTypes.UNIT}`, () => {
      const other = new RaceState();

      race.setSession(session());

      expect(other.getSnapshot().session).to.equal(null);
    });
  });

  describe('setSession', () => {
    it(`should replace the session ${TestTypes.UNIT}`, () => {
      race.setSession(session());

      race.setSession(session({ sessionId: '556:0', sessionPhase: 'Racing' }));

      expect(race.getSnapshot().session).to.deep.equal(
        session({ sessionId: '556:0', sessionPhase: 'Racing' }),
      );
    });
  });

  describe('updateCarState', () => {
    it(`should add a car under its carIdx when it is not in the field ${TestTypes.UNIT}`, () => {
      race.updateCarState(4, { carIdx: 4, position: 2 });

      expect(race.getSnapshot().field[4]).to.deep.equal({ carIdx: 4, position: 2 });
    });

    it(`should merge the update into the car's existing fields ${TestTypes.UNIT}`, () => {
      race.updateCarState(4, { carIdx: 4, position: 2, driverName: 'Jane' });

      race.updateCarState(4, { position: 1 });

      expect(race.getSnapshot().field[4]).to.deep.equal({
        carIdx: 4,
        position: 1,
        driverName: 'Jane',
      });
    });

    it(`should leave other cars untouched ${TestTypes.UNIT}`, () => {
      race.updateCarState(1, { carIdx: 1, position: 1 });

      race.updateCarState(2, { carIdx: 2, position: 2 });

      expect(race.getSnapshot().field[1]).to.deep.equal({ carIdx: 1, position: 1 });
    });
  });

  describe('setCarState', () => {
    it(`should set the player car's hero as the snapshot's hero ${TestTypes.UNIT}`, () => {
      race.setSession(session());
      const hero = { carIdx: 3, fuelLevel: 12.5 } as HeroState;

      race.setCarState(3, hero);

      expect(race.getSnapshot().hero).to.equal(hero);
    });

    it(`should keep another analysed car's hero out of the snapshot's hero ${TestTypes.UNIT}`, () => {
      race.setSession(session());
      const hero = { carIdx: 5 } as HeroState;

      race.setCarState(5, hero);

      expect(race.getSnapshot().hero).to.equal(null);
      expect(race.analysedCar(5)).to.deep.equal({ hero, pitWindowOpen: false });
    });

    it(`should answer null for a car without analysis ${TestTypes.UNIT}`, () => {
      expect(race.analysedCar(7)).to.equal(null);
    });
  });

  describe('setCarPitWindow', () => {
    it(`should set the player car's pit window as the snapshot's signal ${TestTypes.UNIT}`, () => {
      race.setSession(session());

      race.setCarPitWindow(3, true);

      expect(race.getSnapshot().signals.pitWindowOpen).to.equal(true);
      expect(race.analysedCar(3)?.pitWindowOpen).to.equal(true);
    });

    it(`should keep another car's pit window out of the snapshot's signal ${TestTypes.UNIT}`, () => {
      race.setSession(session());

      race.setCarPitWindow(5, true);

      expect(race.getSnapshot().signals.pitWindowOpen).to.equal(false);
      expect(race.analysedCar(5)?.pitWindowOpen).to.equal(true);
    });
  });

  describe('updateSignals', () => {
    it(`should merge a partial update and keep the other signals ${TestTypes.UNIT}`, () => {
      race.updateSignals({ activeBattles: [{ leadCarIdx: 0, trailCarIdx: 1 }] });

      race.updateSignals({ pitWindowOpen: true });

      expect(race.getSnapshot().signals).to.deep.equal({
        pitWindowOpen: true,
        activeBattles: [{ leadCarIdx: 0, trailCarIdx: 1 }],
        gaps: [],
      });
    });
  });

  describe('reset', () => {
    it(`should clear the session, field, hero and signals ${TestTypes.UNIT}`, () => {
      race.setSession(session());
      race.updateCarState(1, { carIdx: 1 });
      race.setCarState(3, { carIdx: 3 } as HeroState);
      race.updateSignals({ pitWindowOpen: true });

      race.reset();

      expect(race.getSnapshot()).to.deep.equal({
        session: null,
        field: {},
        hero: null,
        signals: { pitWindowOpen: false, activeBattles: [], gaps: [] },
      });
    });

    it(`should forget the analysed cars ${TestTypes.UNIT}`, () => {
      race.setCarState(5, { carIdx: 5 } as HeroState);

      race.reset();

      expect(race.analysedCar(5)).to.equal(null);
    });

    it(`should keep the same state object so earlier snapshots see the reset ${TestTypes.UNIT}`, () => {
      const before = race.getSnapshot();
      race.updateCarState(1, { carIdx: 1 });

      race.reset();

      expect(before.field).to.deep.equal({});
    });
  });
});
