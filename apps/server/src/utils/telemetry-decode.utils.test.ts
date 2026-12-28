import { expect } from 'chai';
import { restore, useFakeTimers } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { parseEntries } from './stream-entries.utils.js';
import { parseRawFrame, toLiveFrame, toSessionFrame } from './telemetry-decode.utils.js';

/** Builds a stream entry exactly as the Rust publisher writes it and returns its decoded raw frame. */
function wireFrame(fields: Record<string, string>) {
  const [entry] = parseEntries([['1-1', Object.entries(fields).flat()]]);
  return parseRawFrame(entry.payload)!;
}

describe('telemetry decode', () => {
  afterEach(() => {
    restore();
  });

  describe('parseRawFrame', () => {
    it(`should return the object when the payload is a JSON object ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('{"_ts":1,"Gear":3}')).to.deep.equal({ _ts: 1, Gear: 3 });
    });

    it(`should return null when the payload is not JSON ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('not json')).to.equal(null);
    });

    it(`should return null when the payload is empty ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('')).to.equal(null);
    });

    it(`should return null when the payload is a JSON number ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('42')).to.equal(null);
    });

    it(`should return null when the payload is a JSON string ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('"frame"')).to.equal(null);
    });

    it(`should return null when the payload is JSON null ${TestTypes.UNIT}`, () => {
      expect(parseRawFrame('null')).to.equal(null);
    });
  });

  describe('toLiveFrame', () => {
    it(`should decode every field by its SDK variable name when the entry comes off the wire ${TestTypes.UNIT}`, () => {
      const raw = wireFrame({
        _ts: '1733400000123',
        _client: 'rig-1',
        SessionTime: '512.25',
        SessionNum: '2',
        SessionState: '4',
        SessionFlags: '4',
        PlayerCarIdx: '7',
        Lap: '8',
        LapCompleted: '7',
        LapDistPct: '0.42',
        OnPitRoad: 'false',
        PlayerCarInPitStall: 'false',
        PitstopActive: 'true',
        IsOnTrack: 'true',
        PlayerCarMyIncidentCount: '3',
        PlayerCarTeamIncidentCount: '17',
        PlayerCarDriverIncidentCount: '3',
        PitSvFuel: '35.5',
        Speed: '61.2',
        Gear: '5',
        RPM: '7200.5',
        Throttle: '0.9',
        Brake: '0',
        LatAccel: '1.5',
        LongAccel: '-2.25',
        CamCarIdx: '3',
        CamGroupNumber: '9',
        CamCameraNumber: '1',
        CarIdxLapDistPct: '[0.1,0.42]',
        CarIdxTrackSurface: '[3,1]',
      });

      expect(toLiveFrame(raw)).to.deep.equal({
        ts: 1733400000123,
        clientId: 'rig-1',
        sessionTime: 512.25,
        sessionNum: 2,
        sessionState: 4,
        sessionFlags: 4,
        playerCarIdx: 7,
        lap: 8,
        lapCompleted: 7,
        lapDistPct: 0.42,
        onPitRoad: false,
        inPitStall: false,
        pitstopActive: true,
        isOnTrack: true,
        playerCarMyIncidentCount: 3,
        playerCarTeamIncidentCount: 17,
        playerCarDriverIncidentCount: 3,
        pitSvFuel: 35.5,
        speed: 61.2,
        gear: 5,
        rpm: 7200.5,
        throttle: 0.9,
        brake: 0,
        latAccel: 1.5,
        longAccel: -2.25,
        camCarIdx: 3,
        camGroupNumber: 9,
        camCameraNumber: 1,
        playerCarTowTime: null,
        carIdxLapDistPct: [0.1, 0.42],
        carIdxTrackSurface: [3, 1],
        airTemp: null,
        relativeHumidity: null,
        windVel: null,
        skies: null,
      });
    });

    it(`should use null for scalars and empty arrays when the raw frame is empty ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({}, 99)).to.deep.equal({
        ts: 99,
        clientId: null,
        sessionTime: null,
        sessionNum: null,
        sessionState: null,
        sessionFlags: null,
        playerCarIdx: null,
        lap: null,
        lapCompleted: null,
        lapDistPct: null,
        onPitRoad: null,
        inPitStall: null,
        pitstopActive: null,
        isOnTrack: null,
        playerCarMyIncidentCount: null,
        playerCarTeamIncidentCount: null,
        playerCarDriverIncidentCount: null,
        pitSvFuel: null,
        speed: null,
        gear: null,
        rpm: null,
        throttle: null,
        brake: null,
        latAccel: null,
        longAccel: null,
        camCarIdx: null,
        camGroupNumber: null,
        camCameraNumber: null,
        playerCarTowTime: null,
        carIdxLapDistPct: [],
        carIdxTrackSurface: [],
        airTemp: null,
        relativeHumidity: null,
        windVel: null,
        skies: null,
      });
    });

    it(`should decode the weather ${TestTypes.UNIT}`, () => {
      const frame = toLiveFrame(
        wireFrame({ AirTemp: '23.5', RelativeHumidity: '0.55', WindVel: '2.1', Skies: '1' }),
      );

      expect(frame).to.include({ airTemp: 23.5, relativeHumidity: 0.55, windVel: 2.1, skies: 1 });
    });

    it(`should decode a number as null when the wire value is unavailable ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame(wireFrame({ _ts: '1', LongAccel: '' })).longAccel).to.equal(null);
    });

    it(`should decode the incident count as null, not 0, when the wire value is unavailable ${TestTypes.UNIT}`, () => {
      const frame = toLiveFrame(wireFrame({ _ts: '1', PlayerCarTeamIncidentCount: '' }));

      expect(frame.playerCarTeamIncidentCount).to.equal(null);
    });

    it(`should decode the player-in-car flag as null, not false, when the wire value is unavailable ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame(wireFrame({ _ts: '1', IsOnTrack: '' })).isOnTrack).to.equal(null);
    });

    it(`should decode the weather ${TestTypes.UNIT}`, () => {
      const frame = toLiveFrame(
        wireFrame({ AirTemp: '23.5', RelativeHumidity: '0.55', WindVel: '2.1', Skies: '1' }),
      );

      expect(frame).to.include({ airTemp: 23.5, relativeHumidity: 0.55, windVel: 2.1, skies: 1 });
    });

    it(`should decode a number as null when it is a numeric string ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ Speed: '61.2' }).speed).to.equal(null);
    });

    it(`should decode the weather ${TestTypes.UNIT}`, () => {
      const frame = toLiveFrame(
        wireFrame({ AirTemp: '23.5', RelativeHumidity: '0.55', WindVel: '2.1', Skies: '1' }),
      );

      expect(frame).to.include({ airTemp: 23.5, relativeHumidity: 0.55, windVel: 2.1, skies: 1 });
    });

    it(`should decode a number as null when it is not finite ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ Speed: Number.POSITIVE_INFINITY }).speed).to.equal(null);
    });

    it(`should decode the weather ${TestTypes.UNIT}`, () => {
      const frame = toLiveFrame(
        wireFrame({ AirTemp: '23.5', RelativeHumidity: '0.55', WindVel: '2.1', Skies: '1' }),
      );

      expect(frame).to.include({ airTemp: 23.5, relativeHumidity: 0.55, windVel: 2.1, skies: 1 });
    });

    it(`should decode a number as null when it is NaN ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ Speed: Number.NaN }).speed).to.equal(null);
    });

    it(`should decode a flag as true when the raw value is 1 ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ OnPitRoad: 1 }).onPitRoad).to.equal(true);
    });

    it(`should decode a flag as false when the raw value is 0 ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ OnPitRoad: 0 }).onPitRoad).to.equal(false);
    });

    it(`should decode a flag as null when the raw value is another number ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ OnPitRoad: 2 }).onPitRoad).to.equal(null);
    });

    it(`should decode a flag as null when the raw value is the string "true" ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ OnPitRoad: 'true' }).onPitRoad).to.equal(null);
    });

    it(`should convert numeric strings when an array holds strings ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ CarIdxLapDistPct: ['0.5', 0.25] }).carIdxLapDistPct).to.deep.equal([
        0.5, 0.25,
      ]);
    });

    it(`should decode an array as empty when the raw value is a scalar ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ CarIdxTrackSurface: 3 }).carIdxTrackSurface).to.deep.equal([]);
    });

    it(`should use _ts as the timestamp when it is present ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ _ts: 5 }, 99).ts).to.equal(5);
    });

    it(`should fall back to the receive time when _ts is missing ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({}, 99).ts).to.equal(99);
    });

    it(`should fall back to the receive time when _ts is not a number ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ _ts: 'soon' }, 99).ts).to.equal(99);
    });

    it(`should fall back to the current time when _ts is missing and no receive time is given ${TestTypes.UNIT}`, () => {
      useFakeTimers({ now: 1_700_000_000_000 });

      expect(toLiveFrame({}).ts).to.equal(1_700_000_000_000);
    });

    it(`should keep the client id when the wire id stays a string ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame(wireFrame({ _ts: '1', _client: 'c0ffee-1' })).clientId).to.equal(
        'c0ffee-1',
      );
    });

    it(`should turn the client id back into a string when the wire id looks numeric ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame(wireFrame({ _ts: '1', _client: '12345' })).clientId).to.equal('12345');
    });

    it(`should decode the client id as null when the entry has none ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame(wireFrame({ _ts: '1' })).clientId).to.equal(null);
    });

    it(`should decode the client id as null when it is an empty string ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ _client: '' }).clientId).to.equal(null);
    });

    it(`should decode the client id as null when it is neither string nor number ${TestTypes.UNIT}`, () => {
      expect(toLiveFrame({ _client: true }).clientId).to.equal(null);
    });
  });

  describe('toSessionFrame', () => {
    it(`should decode every field by its SDK variable name when the entry comes off the wire ${TestTypes.UNIT}`, () => {
      const raw = wireFrame({
        _ts: '5',
        _client: 'rig-1',
        FuelLevel: '42.5',
        FuelLevelPct: '0.6',
        FuelUsePerHour: '30.25',
        WaterTemp: '90.5',
        OilTemp: '',
        LapLastLapTime: '91.234',
        LapBestLapTime: '90.5',
        LapCurrentLapTime: '12.75',
        LapDeltaToBestLap: '-0.25',
        SessionLapsRemain: '12',
        SessionTimeRemain: '900.5',
        IncidentCount: '4',
        PlayerCarPosition: '3',
        PlayerCarClassPosition: '2',
        PitSvFlags: '17',
        PitRepairLeft: '10.5',
        PitOptRepairLeft: '20.5',
        CarIdxPosition: '[1,3]',
        CarIdxClassPosition: '[1,2]',
        CarIdxLapCompleted: '[3,4]',
        CarIdxLastLapTime: '[91.5,92.5]',
        CarIdxBestLapTime: '[90.5,91.5]',
        CarIdxEstTime: '[10.5,20.5]',
        CarIdxF2Time: '[0,1.5]',
        CarIdxOnPitRoad: '[false,true]',
        CarIdxTireCompound: '[0,1]',
        CarIdxFastRepairsUsed: '[0,2]',
        Precipitation: '0.25',
        TrackWetness: '3',
        WeatherDeclaredWet: 'true',
      });

      expect(toSessionFrame(raw)).to.deep.equal({
        ts: 5,
        clientId: 'rig-1',
        fuelLevel: 42.5,
        fuelLevelPct: 0.6,
        fuelUsePerHour: 30.25,
        waterTemp: 90.5,
        oilTemp: null,
        lapLastLapTime: 91.234,
        lapBestLapTime: 90.5,
        lapCurrentLapTime: 12.75,
        lapDeltaToBestLap: -0.25,
        sessionLapsRemain: 12,
        sessionTimeRemain: 900.5,
        incidentCount: 4,
        playerCarPosition: 3,
        playerCarClassPosition: 2,
        pitSvFlags: 17,
        pitRepairLeft: 10.5,
        pitOptRepairLeft: 20.5,
        carIdxPosition: [1, 3],
        carIdxClassPosition: [1, 2],
        carIdxLapCompleted: [3, 4],
        carIdxLastLapTime: [91.5, 92.5],
        carIdxBestLapTime: [90.5, 91.5],
        carIdxEstTime: [10.5, 20.5],
        carIdxF2Time: [0, 1.5],
        carIdxOnPitRoad: [false, true],
        carIdxTireCompound: [0, 1],
        carIdxFastRepairsUsed: [0, 2],
        carIdxSessionFlags: [],
        precipitation: 0.25,
        trackWetness: 3,
        declaredWet: true,
      });
    });

    it(`should use null for scalars and empty arrays when the raw frame is empty ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({}, 99)).to.deep.equal({
        ts: 99,
        clientId: null,
        fuelLevel: null,
        fuelLevelPct: null,
        fuelUsePerHour: null,
        waterTemp: null,
        oilTemp: null,
        lapLastLapTime: null,
        lapBestLapTime: null,
        lapCurrentLapTime: null,
        lapDeltaToBestLap: null,
        sessionLapsRemain: null,
        sessionTimeRemain: null,
        incidentCount: null,
        playerCarPosition: null,
        playerCarClassPosition: null,
        pitSvFlags: null,
        pitRepairLeft: null,
        pitOptRepairLeft: null,
        carIdxPosition: [],
        carIdxClassPosition: [],
        carIdxLapCompleted: [],
        carIdxLastLapTime: [],
        carIdxBestLapTime: [],
        carIdxEstTime: [],
        carIdxF2Time: [],
        carIdxOnPitRoad: [],
        carIdxTireCompound: [],
        carIdxFastRepairsUsed: [],
        carIdxSessionFlags: [],
        precipitation: null,
        trackWetness: null,
        declaredWet: null,
      });
    });

    it(`should decode remaining laps as null when the wire value is the unlimited sentinel ${TestTypes.UNIT}`, () => {
      const frame = toSessionFrame(wireFrame({ _ts: '5', SessionLapsRemain: '32767' }));

      expect(frame.sessionLapsRemain).to.equal(null);
    });

    it(`should decode remaining laps as null when they exceed the unlimited sentinel ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionLapsRemain: 32768 }).sessionLapsRemain).to.equal(null);
    });

    it(`should keep remaining laps when they are just below the unlimited sentinel ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionLapsRemain: 32766 }).sessionLapsRemain).to.equal(32766);
    });

    it(`should keep remaining laps when they are zero ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionLapsRemain: 0 }).sessionLapsRemain).to.equal(0);
    });

    it(`should decode remaining laps as null when they are negative ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionLapsRemain: -1 }).sessionLapsRemain).to.equal(null);
    });

    it(`should decode remaining time as null when the wire value is the unlimited sentinel ${TestTypes.UNIT}`, () => {
      const frame = toSessionFrame(wireFrame({ _ts: '5', SessionTimeRemain: '604800' }));

      expect(frame.sessionTimeRemain).to.equal(null);
    });

    it(`should keep remaining time when it is just below the unlimited sentinel ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionTimeRemain: 604799.5 }).sessionTimeRemain).to.equal(604799.5);
    });

    it(`should keep remaining time when it is zero ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionTimeRemain: 0 }).sessionTimeRemain).to.equal(0);
    });

    it(`should decode remaining time as null when it is negative ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ SessionTimeRemain: -1 }).sessionTimeRemain).to.equal(null);
    });

    it(`should decode a 0/1 array as booleans when the pit-road array is numeric ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ CarIdxOnPitRoad: [0, 1, 0] }).carIdxOnPitRoad).to.deep.equal([
        false,
        true,
        false,
      ]);
    });

    it(`should decode the pit-road array as empty when the pre-fix client sent a scalar bool string ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ CarIdxOnPitRoad: 'true' }).carIdxOnPitRoad).to.deep.equal([]);
    });

    it(`should decode other values as false when the pit-road array holds them ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({ CarIdxOnPitRoad: ['true', 2, null] }).carIdxOnPitRoad).to.deep.equal([
        false,
        false,
        false,
      ]);
    });

    it(`should fall back to the receive time when _ts is missing ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame({}, 42).ts).to.equal(42);
    });

    it(`should turn the client id back into a string when the wire id looks numeric ${TestTypes.UNIT}`, () => {
      expect(toSessionFrame(wireFrame({ _ts: '1', _client: '12345' })).clientId).to.equal('12345');
    });
  });
});
