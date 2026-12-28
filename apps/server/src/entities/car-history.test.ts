import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { CarHistory, type HistoryInput } from './car-history.js';

const at = (o: Partial<HistoryInput>): HistoryInput => ({
  lap: 0,
  driverId: '100',
  classPosition: 4,
  racing: true,
  now: 0,
  ...o,
});

describe('CarHistory', () => {
  let h: CarHistory;
  beforeEach(() => (h = new CarHistory()));

  it(`counts each driver once ${TestTypes.UNIT}`, () => {
    expect(h.onCar(0, at({ driverId: null })).driversSeen).to.equal(null);
    h.onCar(0, at({}));
    h.onCar(0, at({ driverId: '101' }));
    expect(h.onCar(0, at({})).driversSeen).to.equal(2);
  });

  it(`takes the class position 5 s after the first lap, once ${TestTypes.UNIT}`, () => {
    h.onCar(0, at({ lap: 0 }));
    expect(h.onCar(0, at({ lap: 1, now: 1000 })).startPosition).to.equal(null);
    expect(h.onCar(0, at({ lap: 1, now: 5999 })).started).to.equal(null);
    expect(h.onCar(0, at({ lap: 1, classPosition: 6, now: 6000 })).started).to.deep.equal({
      classPosition: 6,
      lap: 1,
    });
    const later = h.onCar(0, at({ lap: 2, classPosition: 1, now: 90_000 }));
    expect(later.started).to.equal(null);
    expect(later.startPosition).to.deep.equal({ classPosition: 6, lap: 1 });
  });

  it(`records the lap it was taken on when the start was missed ${TestTypes.UNIT}`, () => {
    h.onCar(0, at({ lap: 13 }));
    h.onCar(0, at({ lap: 14, now: 0 }));
    expect(h.onCar(0, at({ lap: 14, now: 5000 })).started).to.deep.equal({
      classPosition: 4,
      lap: 14,
    });
  });

  it(`takes nothing outside racing or while unclassified, then tries the next lap ${TestTypes.UNIT}`, () => {
    h.onCar(0, at({ lap: 0, racing: false }));
    h.onCar(0, at({ lap: 1, racing: false }));
    expect(h.onCar(0, at({ lap: 1, now: 9000 })).startPosition).to.equal(null);
    h.onCar(0, at({ lap: 2, now: 10_000 }));
    h.onCar(0, at({ lap: 2, classPosition: 0, now: 15_000 }));
    h.onCar(0, at({ lap: 3, now: 20_000 }));
    expect(h.onCar(0, at({ lap: 3, now: 25_000 })).started?.lap).to.equal(3);
  });

  it(`lets the stored record win ${TestTypes.UNIT}`, () => {
    h.onCar(0, at({ driverId: '100' }));
    h.seed(0, { driverIds: ['100', '102'], start: { classPosition: 9, lap: 1 } });
    const out = h.onCar(0, at({ lap: 40 }));
    expect(out).to.include({ driversSeen: 2, started: null });
    expect(out.startPosition).to.deep.equal({ classPosition: 9, lap: 1 });
  });
});
