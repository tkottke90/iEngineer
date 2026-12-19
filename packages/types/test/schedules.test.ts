import { expect } from 'chai';
import { hourKey, hoursTouched, missingSettings, raceHours, slotsOf } from '../src/schedules.js';

describe('slotsOf', () => {
  it('gives equal slots when the stint length divides the race', () => {
    expect(slotsOf({ durationMin: 180, stintMin: 60 })).to.deep.equal([
      { n: 1, startMin: 0, endMin: 60 },
      { n: 2, startMin: 60, endMin: 120 },
      { n: 3, startMin: 120, endMin: 180 },
    ]);
  });

  it('ends with a shorter slot for whatever remains', () => {
    const slots = slotsOf({ durationMin: 1440, stintMin: 55 });
    expect(slots).to.have.length(27);
    expect(slots[25]).to.deep.equal({ n: 26, startMin: 1375, endMin: 1430 });
    expect(slots[26]).to.deep.equal({ n: 27, startMin: 1430, endMin: 1440 });
  });

  it('gives one slot when the stint is longer than the race', () => {
    expect(slotsOf({ durationMin: 30, stintMin: 55 })).to.deep.equal([
      { n: 1, startMin: 0, endMin: 30 },
    ]);
  });

  it('gives no slots until both settings are set', () => {
    expect(slotsOf({ durationMin: null, stintMin: 55 })).to.deep.equal([]);
    expect(slotsOf({ durationMin: 1440, stintMin: null })).to.deep.equal([]);
  });
});

describe('missingSettings', () => {
  it('names the unset required settings in order', () => {
    expect(missingSettings({ durationMin: null, stintMin: 55, lapTimeMs: null })).to.deep.equal([
      'durationMin',
      'lapTimeMs',
    ]);
    expect(missingSettings({ durationMin: 60, stintMin: 55, lapTimeMs: 100_000 })).to.deep.equal(
      [],
    );
  });
});

describe('race hours', () => {
  it('keys an instant by its UTC hour', () => {
    expect(hourKey(Date.parse('2027-01-23T19:42:10Z'))).to.equal('2027-01-23T19:00:00.000Z');
  });

  it('lists every hour the race window touches', () => {
    expect(raceHours({ startsAt: '2027-01-23T18:30:00Z', durationMin: 120 })).to.deep.equal([
      '2027-01-23T18:00:00.000Z',
      '2027-01-23T19:00:00.000Z',
      '2027-01-23T20:00:00.000Z',
    ]);
  });

  it('does not count the hour the window ends on', () => {
    expect(raceHours({ startsAt: '2027-01-23T18:00:00Z', durationMin: 60 })).to.deep.equal([
      '2027-01-23T18:00:00.000Z',
    ]);
    expect(hoursTouched(0, 3_600_000)).to.have.length(1);
  });

  it('has no hours without a start or a duration', () => {
    expect(raceHours({ startsAt: null, durationMin: 60 })).to.deep.equal([]);
    expect(raceHours({ startsAt: '2027-01-23T18:00:00Z', durationMin: null })).to.deep.equal([]);
  });
});
