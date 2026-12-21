import { describe, it } from 'mocha';
import { expect } from 'chai';
import { parseEntries } from '../../../src/redis/consumer.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from '../../../src/telemetry/decode.js';

/** Build a stream entry exactly as the Rust publisher writes it. */
function entry(fields: Record<string, string>): [string, string[]][] {
  return [['1-1', Object.entries(fields).flat()]];
}

describe('telemetry decode (wire contract)', () => {
  it('decodes a live entry by SDK variable name', () => {
    const [e] = parseEntries(
      entry({
        _ts: '1733400000123',
        SessionTime: '512.25',
        SessionNum: '2',
        SessionFlags: '4',
        LapCompleted: '7',
        Lap: '8',
        LapDistPct: '0.42',
        OnPitRoad: 'false',
        PlayerCarInPitStall: 'false',
        PitSvFuel: '35.5',
        Speed: '61.2',
        Gear: '5',
        CamCarIdx: '3',
        CamGroupNumber: '9',
        CamCameraNumber: '1',
        CarIdxLapDistPct: '[0.1,0.42]',
        LongAccel: '',
      }),
    );
    const f = toLiveFrame(parseRawFrame(e.payload)!);
    expect(f).to.include({
      ts: 1733400000123,
      sessionTime: 512.25,
      sessionNum: 2,
      sessionFlags: 4,
      lapCompleted: 7,
      lap: 8,
      onPitRoad: false,
      inPitStall: false,
      pitSvFuel: 35.5,
      speed: 61.2,
      gear: 5,
      camCarIdx: 3,
      camGroupNumber: 9,
      camCameraNumber: 1,
      playerCarTowTime: null,
    });
    expect(f.longAccel, 'unavailable → null').to.equal(null);
    expect(f.brake, 'missing → null').to.equal(null);
    expect(f.carIdxLapDistPct).to.deep.equal([0.1, 0.42]);
  });

  it('decodes the player-in-car flag and the incident counters', () => {
    const [e] = parseEntries(
      entry({
        _ts: '9',
        IsOnTrack: 'true',
        PlayerCarMyIncidentCount: '3',
        PlayerCarTeamIncidentCount: '17',
        PlayerCarDriverIncidentCount: '3',
      }),
    );
    const f = toLiveFrame(parseRawFrame(e.payload)!);
    expect(f).to.include({
      isOnTrack: true,
      playerCarMyIncidentCount: 3,
      playerCarTeamIncidentCount: 17,
      playerCarDriverIncidentCount: 3,
    });
    const [gone] = parseEntries(
      entry({ _ts: '10', IsOnTrack: '', PlayerCarTeamIncidentCount: '' }),
    );
    const g = toLiveFrame(parseRawFrame(gone.payload)!);
    expect(g.isOnTrack, 'unavailable → null, not false').to.equal(null);
    expect(g.playerCarTeamIncidentCount, 'unavailable → null, not 0').to.equal(null);
  });

  it('decodes a session entry and maps unlimited sentinels to null', () => {
    const [e] = parseEntries(
      entry({
        _ts: '5',
        FuelLevel: '42.5',
        LapLastLapTime: '91.234',
        SessionLapsRemain: '32767',
        SessionTimeRemain: '604800',
        PitSvFlags: '17',
        CarIdxOnPitRoad: '[false,true]',
        CarIdxLapCompleted: '[3,4]',
      }),
    );
    const f = toSessionFrame(parseRawFrame(e.payload)!);
    expect(f).to.include({
      ts: 5,
      fuelLevel: 42.5,
      lapLastLapTime: 91.234,
      sessionLapsRemain: null,
      sessionTimeRemain: null,
      pitSvFlags: 17,
    });
    expect(f.carIdxOnPitRoad).to.deep.equal([false, true]);
    expect(f.carIdxLapCompleted).to.deep.equal([3, 4]);
  });

  it('decodes a 0/1 bool array, and a scalar bool string yields no array', () => {
    const f = toSessionFrame({ _ts: 1, CarIdxOnPitRoad: [0, 1, 0] });
    expect(f.carIdxOnPitRoad).to.deep.equal([false, true, false]);
    // The pre-fix client sent "true"/"false" for the whole array.
    expect(toSessionFrame({ _ts: 1, CarIdxOnPitRoad: 'true' }).carIdxOnPitRoad).to.deep.equal([]);
  });

  it('keeps finite remaining laps/time', () => {
    const f = toSessionFrame({ _ts: 1, SessionLapsRemain: 12, SessionTimeRemain: 900.5 });
    expect(f.sessionLapsRemain).to.equal(12);
    expect(f.sessionTimeRemain).to.equal(900.5);
  });

  it('falls back to receive time without _ts and rejects non-object payloads', () => {
    expect(toLiveFrame({}, 99).ts).to.equal(99);
    expect(parseRawFrame('not json')).to.equal(null);
    expect(parseRawFrame('42')).to.equal(null);
  });

  it('decodes the publishing client, whether the id stays a string or looks numeric', () => {
    const [a] = parseEntries(entry({ _ts: '1', _client: 'c0ffee-1' }));
    const [b] = parseEntries(entry({ _ts: '1', _client: '12345' }));
    const [c] = parseEntries(entry({ _ts: '1' }));
    expect(toLiveFrame(parseRawFrame(a.payload)!).clientId).to.equal('c0ffee-1');
    expect(toSessionFrame(parseRawFrame(b.payload)!).clientId).to.equal('12345');
    expect(toLiveFrame(parseRawFrame(c.payload)!).clientId).to.equal(null);
  });
});
