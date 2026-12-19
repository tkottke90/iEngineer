import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { OccupancyTracker, driverKey } from './occupancy.js';

const a = { id: '1', name: 'Ann' };
const b = { id: '2', name: 'Bob' };
const track = (lap: number, now: number) => ({ onPitRoad: false, lap, now });
const pit = (lap: number, now: number) => ({ onPitRoad: true, lap, now });

describe('driverKey', () => {
  it(`prefers the customer id, falls back to the name ${TestTypes.UNIT}`, () => {
    expect(driverKey({ user_id: 841653, user_name: 'Ann' })).to.equal('841653');
    expect(driverKey({ user_name: 'Ann' })).to.equal('name:Ann');
  });
});

describe('OccupancyTracker', () => {
  it(`opens the first occupant once and stays quiet while nothing changes ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    expect(o.observe(0, a, track(0, 1000)).records).to.have.length(1);
    expect(o.observe(0, a, track(0, 2000)).records).to.have.length(0);
    expect(o.occupant(0)).to.deep.equal(a);
  });

  it(`applies a change seen on pit road at the pit exit ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    o.observe(0, a, track(3, 1000));
    o.observe(0, b, pit(3, 5000)); // YAML updated while stopped
    expect(o.occupant(0)).to.deep.equal(a);
    const recs = o.onPitExit(0, 9000, 3);
    expect(recs.map((r) => [r.driverId, r.startedAt, r.endedAt, r.midStint])).to.deep.equal([
      ['1', 1000, 9000, false],
      ['2', 9000, null, false],
    ]);
  });

  it(`back-dates a change seen on track within the window to the pit exit ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    o.observe(0, a, track(3, 1000));
    o.onPitExit(0, 9000, 3);
    const r = o.observe(0, b, track(3, 40_000)); // the YAML lagged
    expect(r.backdatedToExit).to.equal(true);
    expect(r.records[1]).to.include({ driverId: '2', startedAt: 9000, midStint: false });
    expect(r.records[0]).to.include({ driverId: '1', endedAt: 9000 });
  });

  it(`records a change after the window as mid-stint, at the time it was seen ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    o.observe(0, a, track(3, 1000));
    o.onPitExit(0, 9000, 3);
    const r = o.observe(0, b, track(5, 400_000));
    expect(r.backdatedToExit).to.equal(false);
    expect(r.records[1]).to.include({ driverId: '2', startedAt: 400_000, midStint: true });
  });

  it(`drops a pending swap that reverts before the exit ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    o.observe(0, a, track(3, 1000));
    o.observe(0, b, pit(3, 5000));
    o.observe(0, a, pit(3, 6000));
    expect(o.onPitExit(0, 9000, 3)).to.have.length(0);
  });

  it(`ignores a car missing from the session data ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    expect(o.observe(0, null, track(0, 1)).records).to.have.length(0);
  });

  it(`closes everything at session end ${TestTypes.UNIT}`, () => {
    const o = new OccupancyTracker('k');
    o.observe(0, a, track(0, 1000));
    o.observe(1, b, track(0, 1000));
    expect(o.closeAll(5000).map((r) => r.endedAt)).to.deep.equal([5000, 5000]);
    expect(o.occupant(0)).to.equal(null);
  });
});
