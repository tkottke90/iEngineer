import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import {
  coerceFieldValue,
  entryTimestamp,
  parseEntries,
  payloadClient,
  type RawStreamEntry,
} from './stream-entries.utils.js';

describe('stream entries', () => {
  describe('coerceFieldValue', () => {
    it(`should return null when the value is empty (iRacing "Unavailable") ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('')).to.equal(null);
    });

    it(`should return a number array when the value is a JSON number array ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('[1,3,2,4]')).to.deep.equal([1, 3, 2, 4]);
    });

    it(`should return a boolean array when the value is a JSON boolean array ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('[false,true]')).to.deep.equal([false, true]);
    });

    it(`should return an empty array when the value is "[]" ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('[]')).to.deep.equal([]);
    });

    it(`should return the raw string when the value is bracketed but not valid JSON ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('[abc]')).to.equal('[abc]');
    });

    it(`should return the raw string when the value opens a bracket but never closes it ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('[1,2')).to.equal('[1,2');
    });

    it(`should return true when the value is "true" ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('true')).to.equal(true);
    });

    it(`should return false when the value is "false" ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('false')).to.equal(false);
    });

    it(`should return the raw string when a boolean is not lower case ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('True')).to.equal('True');
    });

    it(`should return zero when the value is "0" ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('0')).to.equal(0);
    });

    it(`should return an integer when the value is a positive integer ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('1719619200456')).to.equal(1719619200456);
    });

    it(`should return a negative integer when the value has a leading minus ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('-3')).to.equal(-3);
    });

    it(`should return a decimal when the value is a decimal ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('28.5')).to.equal(28.5);
    });

    it(`should return a negative decimal when the value is a negative decimal ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('-0.25')).to.equal(-0.25);
    });

    it(`should return the raw string when the number uses exponent notation ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('1e5')).to.equal('1e5');
    });

    it(`should return the raw string when the decimal has no leading digit ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('.5')).to.equal('.5');
    });

    it(`should return the raw string when the decimal has no trailing digit ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('5.')).to.equal('5.');
    });

    it(`should return the raw string when the number is padded with whitespace ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue(' 5')).to.equal(' 5');
    });

    it(`should return the raw string when the number is hexadecimal ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('0x10')).to.equal('0x10');
    });

    it(`should return the raw string when the value is plain text ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('Lime Rock Park')).to.equal('Lime Rock Park');
    });

    it(`should return the raw string when the value is a JSON object ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('{"a":1}')).to.equal('{"a":1}');
    });

    it(`should return the raw string when the value is "null" ${TestTypes.UNIT}`, () => {
      expect(coerceFieldValue('null')).to.equal('null');
    });
  });

  describe('parseEntries', () => {
    it(`should return no entries when the input is empty ${TestTypes.UNIT}`, () => {
      expect(parseEntries([])).to.deep.equal([]);
    });

    it(`should pass the payload field through verbatim when the entry is an event ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['1-1', ['payload', '{"active":true,"ts":123}']]];

      expect(parseEntries(raw)).to.deep.equal([{ id: '1-1', payload: '{"active":true,"ts":123}' }]);
    });

    it(`should use only the payload field when an event entry carries other fields too ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['1-1', ['source', 'rig', 'payload', '{"ts":1}']]];

      expect(parseEntries(raw)).to.deep.equal([{ id: '1-1', payload: '{"ts":1}' }]);
    });

    it(`should return an empty payload when the payload field has no value ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['1-1', ['payload']]];

      expect(parseEntries(raw)).to.deep.equal([{ id: '1-1', payload: '' }]);
    });

    it(`should treat "payload" as an ordinary value when it sits at an odd index ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['1-1', ['SessionType', 'payload', 'Lap', '3']]];

      expect(JSON.parse(parseEntries(raw)[0].payload)).to.deep.equal({
        SessionType: 'payload',
        Lap: 3,
      });
    });

    it(`should use the payload field when "payload" also appears earlier as a value ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['1-1', ['note', 'payload', 'payload', '{"ts":1}']]];

      expect(parseEntries(raw)).to.deep.equal([{ id: '1-1', payload: '{"ts":1}' }]);
    });

    it(`should reconstruct a typed tick when the entry is field-per-column telemetry ${TestTypes.UNIT}`, () => {
      // Mirrors publish_session/publish_live: _ts + named fields, all string-valued.
      const raw: RawStreamEntry[] = [
        [
          '2-1',
          [
            '_ts',
            '1719619200456',
            'FuelLevel',
            '28.5',
            'SessionFlags',
            '0',
            'CarIdxOnPitRoad',
            'false',
            'CarIdxPosition',
            '[1,3,2,4]',
            'OilTemp',
            '',
          ],
        ],
      ];

      expect(JSON.parse(parseEntries(raw)[0].payload)).to.deep.equal({
        _ts: 1719619200456,
        FuelLevel: 28.5,
        SessionFlags: 0,
        CarIdxOnPitRoad: false,
        CarIdxPosition: [1, 3, 2, 4],
        OilTemp: null,
      });
    });

    it(`should keep the entry id when the entry is field-per-column telemetry ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['2-1', ['_ts', '1']]];

      expect(parseEntries(raw)[0].id).to.equal('2-1');
    });

    it(`should never yield an empty payload when a telemetry entry has fields (parse-error spam regression) ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['3-1', ['_ts', '1', 'FuelLevel', '10']]];

      expect(parseEntries(raw)[0].payload).to.equal('{"_ts":1,"FuelLevel":10}');
    });

    it(`should return an empty object payload when the field list is empty ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['4-1', []]];

      expect(parseEntries(raw)).to.deep.equal([{ id: '4-1', payload: '{}' }]);
    });

    it(`should ignore a trailing field name that has no value ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['5-1', ['FuelLevel', '10', 'OilTemp']]];

      expect(JSON.parse(parseEntries(raw)[0].payload)).to.deep.equal({ FuelLevel: 10 });
    });

    it(`should keep the last value when a field name repeats ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['6-1', ['Gear', '3', 'Gear', '4']]];

      expect(JSON.parse(parseEntries(raw)[0].payload)).to.deep.equal({ Gear: 4 });
    });

    it(`should drop an entry when its field list is null (a trimmed pending message) ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [['7-1', null]];

      expect(parseEntries(raw)).to.deep.equal([]);
    });

    it(`should keep the other entries in order when one of them was trimmed ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [
        ['8-1', ['payload', '{"ts":1}']],
        ['8-2', null],
        ['8-3', ['payload', '{"ts":3}']],
      ];

      expect(parseEntries(raw)).to.deep.equal([
        { id: '8-1', payload: '{"ts":1}' },
        { id: '8-3', payload: '{"ts":3}' },
      ]);
    });

    it(`should parse each entry by its own encoding when a batch mixes encodings ${TestTypes.UNIT}`, () => {
      const raw: RawStreamEntry[] = [
        ['9-1', ['payload', '{"ts":1}']],
        ['9-2', ['_ts', '2']],
      ];

      expect(parseEntries(raw)).to.deep.equal([
        { id: '9-1', payload: '{"ts":1}' },
        { id: '9-2', payload: '{"_ts":2}' },
      ]);
    });
  });

  describe('entryTimestamp', () => {
    it(`should return the millisecond part when the id is <ms>-<seq> ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('1719619200456-3')).to.equal(1719619200456);
    });

    it(`should return the number when the id has no sequence part ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('1719619200456')).to.equal(1719619200456);
    });

    it(`should return zero when the millisecond part is zero ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('0-1')).to.equal(0);
    });

    it(`should return null when the millisecond part is not a number ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('abc-1')).to.equal(null);
    });

    it(`should return null when the millisecond part is fractional ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('1.5-0')).to.equal(null);
    });

    it(`should return null when the millisecond part exceeds the safe integer range ${TestTypes.UNIT}`, () => {
      expect(entryTimestamp('9007199254740993-0')).to.equal(null);
    });
  });

  describe('payloadClient', () => {
    it(`should return the client id when the payload has a string client_id ${TestTypes.UNIT}`, () => {
      expect(payloadClient('{"client_id":"rig-1","ts":1}')).to.equal('rig-1');
    });

    it(`should return an empty string when the payload has no client_id ${TestTypes.UNIT}`, () => {
      expect(payloadClient('{"ts":1}')).to.equal('');
    });

    it(`should return an empty string when client_id is not a string ${TestTypes.UNIT}`, () => {
      expect(payloadClient('{"client_id":42}')).to.equal('');
    });

    it(`should return an empty string when the payload is not JSON ${TestTypes.UNIT}`, () => {
      expect(payloadClient('not json')).to.equal('');
    });

    it(`should return an empty string when the payload is empty ${TestTypes.UNIT}`, () => {
      expect(payloadClient('')).to.equal('');
    });

    it(`should return an empty string when the payload is JSON null ${TestTypes.UNIT}`, () => {
      expect(payloadClient('null')).to.equal('');
    });

    it(`should return an empty string when the payload is a JSON number ${TestTypes.UNIT}`, () => {
      expect(payloadClient('42')).to.equal('');
    });
  });
});
