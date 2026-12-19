import { expect } from 'chai';
import type { SessionDriver } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CarSources } from './car-sources.js';

const T = 100_000;
const inCar = (carIdx = 0) => ({ playerCarIdx: carIdx, isOnTrack: true });
const outOfCar = (carIdx = 0) => ({ playerCarIdx: carIdx, isOnTrack: false });
const drivers = (carIdx: number, userId: number) => [
  { car_idx: carIdx, user_id: userId } as SessionDriver,
];

describe('CarSources', () => {
  let sources: CarSources;

  beforeEach(() => {
    sources = new CarSources();
  });

  describe('#sourceOf', () => {
    it(`should name the one client whose driver is in the car ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', inCar(), T);

      expect(sources.sourceOf(0, T)).to.equal('jane');
    });

    it(`should name nobody for a car whose client's driver is out of it ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', outOfCar(), T);

      expect(sources.sourceOf(0, T)).to.equal(null);
    });

    it(`should drop a client whose last live frame is more than 2 s old ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', inCar(), T);

      expect(sources.sourceOf(0, T + 2_000)).to.equal('jane');
      expect(sources.sourceOf(0, T + 2_001)).to.equal(null);
    });

    it(`should keep each car's own client apart ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 1, 1100);
      sources.live('jane', inCar(0), T);
      sources.live('john', inCar(1), T);

      expect([sources.sourceOf(0, T), sources.sourceOf(1, T)]).to.deep.equal(['jane', 'john']);
    });

    it(`should give the car to the newer claim when two clients' drivers both look in it ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('jane', inCar(), T);
      sources.live('john', inCar(), T + 500);
      sources.live('jane', inCar(), T + 600);

      expect(sources.sourceOf(0, T + 600)).to.equal('john');
    });

    it(`should ignore a team-mate's frozen frames after the swap ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', inCar(), T);
      sources.live('jane', inCar(), T + 1_500);
      sources.join('john', 0, 2000);
      sources.live('john', inCar(), T + 2_000);
      sources.live('jane', inCar(), T + 2_000);

      expect(sources.sourceOf(0, T + 2_000)).to.equal('john');
    });

    it(`should let the session info, changed after the newest claim, settle between candidates ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('jane', inCar(), T);
      sources.live('john', inCar(), T + 500);
      sources.noteDrivers(drivers(0, 1000), T + 1_000);
      sources.live('jane', inCar(), T + 1_000);
      sources.live('john', inCar(), T + 1_000);

      expect(sources.sourceOf(0, T + 1_000)).to.equal('jane');
    });

    it(`should keep the claim when the session info changed before it ${TestTypes.UNIT}`, () => {
      sources.noteDrivers(drivers(0, 1000), T - 1);
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('jane', inCar(), T);
      sources.live('john', inCar(), T + 500);

      expect(sources.sourceOf(0, T + 500)).to.equal('john');
    });

    it(`should never take the car from a lone candidate on the session info's word ${TestTypes.UNIT}`, () => {
      sources.join('john', 0, 2000);
      sources.live('john', inCar(), T);
      sources.noteDrivers(drivers(0, 1000), T + 1_000);
      sources.live('john', inCar(), T + 1_000);

      expect(sources.sourceOf(0, T + 1_000)).to.equal('john');
    });

    it(`should claim again once the driver is back in the car ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('jane', inCar(), T);
      sources.live('john', inCar(), T + 100);
      sources.live('jane', outOfCar(), T + 200);
      sources.live('jane', inCar(), T + 300);
      sources.live('john', inCar(), T + 300);

      expect(sources.sourceOf(0, T + 300)).to.equal('jane');
    });
  });

  describe('#claimedOccupant', () => {
    it(`should be the source's driver ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', inCar(), T);

      expect(sources.claimedOccupant(0, T)).to.equal('1000');
    });

    it(`should be null with no client's driver in the car ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', outOfCar(), T);

      expect(sources.claimedOccupant(0, T)).to.equal(null);
    });
  });

  describe('#feederOf', () => {
    it(`should be the source while there is one ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('jane', outOfCar(), T);
      sources.live('john', inCar(), T);

      expect(sources.feederOf(0, T)).to.equal('john');
    });

    it(`should stay with the last feeder when no driver is in the car ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('john', inCar(), T);
      sources.feederOf(0, T);
      sources.live('john', outOfCar(), T + 100);

      expect(sources.feederOf(0, T + 100)).to.equal('john');
    });

    it(`should fall back to the car's client whose driver is out of it ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.live('jane', outOfCar(), T);

      expect(sources.feederOf(0, T)).to.equal('jane');
    });

    it(`should be null for a car with no client ${TestTypes.UNIT}`, () => {
      expect(sources.feederOf(3, T)).to.equal(null);
    });

    it(`should move on when the feeder leaves ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.live('john', inCar(), T);
      sources.feederOf(0, T);

      sources.leave('john');

      expect(sources.feederOf(0, T + 10_000)).to.equal('jane');
    });
  });

  describe('clients', () => {
    it(`should list a car's clients ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);
      sources.join('john', 0, 2000);
      sources.join('rival', 1, 1100);

      expect(sources.clientsOf(0)).to.deep.equal(['jane', 'john']);
    });

    it(`should follow a client into the car its live frames name ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);

      sources.live('jane', inCar(2), T);

      expect(sources.carOf('jane')).to.equal(2);
    });

    it(`should forget a client that leaves ${TestTypes.UNIT}`, () => {
      sources.join('jane', 0, 1000);

      sources.leave('jane');

      expect([sources.has('jane'), sources.clientsOf(0)]).to.deep.equal([false, []]);
    });
  });
});
