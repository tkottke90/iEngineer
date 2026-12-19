import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { StintTracker } from './stints.js';

describe('StintTracker', () => {
  it(`numbers stints from pit exit to pit entry ${TestTypes.UNIT}`, () => {
    const s = new StintTracker('k');
    expect(s.begin(0, false, 0, 1000, 'a')).to.have.length(1);
    const closed = s.onPitEntry(0, 12, 5000);
    expect(closed[0]).to.include({
      stintNo: 1,
      endedAt: 5000,
      laps: 12,
      closedReason: 'pit_entry',
    });
    expect(s.current(0)).to.equal(null);
    const opened = s.onPitExit(0, 12, 9000, 'a');
    expect(opened[0]).to.include({ stintNo: 2, startedAt: 9000, endedAt: null });
  });

  it(`opens a car first seen on pit road at its first exit ${TestTypes.UNIT}`, () => {
    const s = new StintTracker('k');
    expect(s.begin(0, true, 0, 1000, null)).to.have.length(0);
    expect(s.onPitExit(0, 0, 4000, 'a')[0]).to.include({ stintNo: 1 });
  });

  it(`rewrites the open stint when its driver is placed after the fact ${TestTypes.UNIT}`, () => {
    const s = new StintTracker('k');
    s.begin(0, false, 0, 1000, 'a');
    const r = s.setDriver(0, 'b');
    expect(r[0]).to.include({ stintNo: 1, driverId: 'b', endedAt: null });
    expect(s.setDriver(0, 'b')).to.have.length(0);
  });

  it(`closes open stints at session end ${TestTypes.UNIT}`, () => {
    const s = new StintTracker('k');
    s.begin(0, false, 2, 1000, 'a');
    const r = s.closeAll(9000, () => 7);
    expect(r[0]).to.include({ laps: 5, closedReason: 'session_end' });
  });
});
