import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { isSchemaNotReady, sqlStateOf } from './sql-errors.utils.js';

describe('sql-errors utils', () => {
  describe('sqlStateOf', () => {
    it(`should return sqlState when the error is a Prisma SqlQueryError ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf({ sqlState: '42P01' })).to.equal('42P01');
    });

    it(`should return code when the error comes from the pg pool ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf({ code: '23505' })).to.equal('23505');
    });

    it(`should prefer sqlState when the error carries both ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf({ sqlState: '42703', code: 'ECONNREFUSED' })).to.equal('42703');
    });

    it(`should return null when the error has neither ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf(new Error('boom'))).to.equal(null);
    });

    it(`should return null when the state is not a string ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf({ code: 42 })).to.equal(null);
    });

    it(`should return null when the error is null ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf(null)).to.equal(null);
    });

    it(`should return null when the error is a string ${TestTypes.UNIT}`, () => {
      expect(sqlStateOf('42P01')).to.equal(null);
    });
  });

  describe('isSchemaNotReady', () => {
    it(`should be true when a table is missing (42P01) ${TestTypes.UNIT}`, () => {
      expect(isSchemaNotReady({ sqlState: '42P01' })).to.equal(true);
    });

    it(`should be true when a column is missing (42703) ${TestTypes.UNIT}`, () => {
      expect(isSchemaNotReady({ code: '42703' })).to.equal(true);
    });

    it(`should be false when the error is a unique violation ${TestTypes.UNIT}`, () => {
      expect(isSchemaNotReady({ code: '23505' })).to.equal(false);
    });

    it(`should be false when the error has no SQLSTATE ${TestTypes.UNIT}`, () => {
      expect(isSchemaNotReady(new Error('connect ECONNREFUSED'))).to.equal(false);
    });
  });
});
