import { expect } from 'chai';
import { z } from 'zod';
import { TestTypes } from '../../test/helpers/test-types.js';
import { jsonCodec } from './zod.utils.js';

const codec = jsonCodec(z.object({ type: z.string(), count: z.number().optional() }));

describe('jsonCodec', () => {
  describe('decode', () => {
    it(`should return the parsed object when the string is valid JSON matching the schema ${TestTypes.UNIT}`, () => {
      expect(codec.parse('{"type":"camera:set","count":2}')).to.deep.equal({
        type: 'camera:set',
        count: 2,
      });
    });

    it(`should strip keys the schema does not declare ${TestTypes.UNIT}`, () => {
      expect(codec.parse('{"type":"camera:set","extra":true}')).to.deep.equal({
        type: 'camera:set',
      });
    });

    it(`should fail with an invalid_format json issue when the string is not JSON ${TestTypes.UNIT}`, () => {
      const result = codec.safeParse('not json');

      expect(result.success).to.be.false;
      expect(result.error?.issues[0]).to.include({ code: 'invalid_format', format: 'json' });
    });

    it(`should fail with an invalid_format json issue when the string is empty ${TestTypes.UNIT}`, () => {
      const result = codec.safeParse('');

      expect(result.error?.issues[0]).to.include({ code: 'invalid_format', format: 'json' });
    });

    it(`should fail with the schema's issue when the JSON does not match the schema ${TestTypes.UNIT}`, () => {
      const result = codec.safeParse('{"type":7}');

      expect(result.success).to.be.false;
      expect(result.error?.issues[0]).to.include({ code: 'invalid_type' });
      expect(result.error?.issues[0].path).to.deep.equal(['type']);
    });

    it(`should fail when the input is not a string ${TestTypes.UNIT}`, () => {
      expect(codec.safeParse({ type: 'camera:set' }).success).to.be.false;
    });
  });

  describe('encode', () => {
    it(`should return the JSON string of a valid value ${TestTypes.UNIT}`, () => {
      expect(codec.encode({ type: 'camera:set', count: 2 })).to.equal(
        '{"type":"camera:set","count":2}',
      );
    });

    it(`should throw when the value does not match the schema ${TestTypes.UNIT}`, () => {
      expect(() => codec.encode({ type: 7 } as unknown as { type: string })).to.throw(z.ZodError);
    });
  });
});
