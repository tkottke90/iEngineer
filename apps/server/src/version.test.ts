import { expect } from 'chai';
import { TestTypes } from '../test/helpers/test-types.js';
import { SERVER_MAJOR, cleanVersion, isCompatibleClient, majorOf } from './version.js';

describe('version', () => {
  describe('majorOf', () => {
    it(`should read the major of a version ${TestTypes.UNIT}`, () => {
      expect(majorOf('3.4.5')).to.equal(3);
      expect(majorOf('12.0.0')).to.equal(12);
    });

    it(`should read a missing or malformed version as 0 ${TestTypes.UNIT}`, () => {
      expect(majorOf(undefined)).to.equal(0);
      expect(majorOf(null)).to.equal(0);
      expect(majorOf('')).to.equal(0);
      expect(majorOf('latest')).to.equal(0);
    });
  });

  describe('cleanVersion', () => {
    it(`should keep a plain MAJOR.MINOR.PATCH ${TestTypes.UNIT}`, () => {
      expect(cleanVersion('1.3.0')).to.equal('1.3.0');
    });

    it(`should drop anything else ${TestTypes.UNIT}`, () => {
      for (const v of ['1.3.0-rc.1', '1.3', 'v1.3.0', '1.3.0 ', '', undefined, null])
        expect(cleanVersion(v)).to.equal(null);
    });
  });

  describe('isCompatibleClient', () => {
    it(`should accept the server's major with any minor and patch ${TestTypes.UNIT}`, () => {
      expect(isCompatibleClient(`${SERVER_MAJOR}.0.0`)).to.equal(true);
      expect(isCompatibleClient(`${SERVER_MAJOR}.7.3`)).to.equal(true);
    });

    it(`should refuse another major, an older client and a missing version ${TestTypes.UNIT}`, () => {
      expect(isCompatibleClient(`${SERVER_MAJOR + 1}.0.0`)).to.equal(false);
      expect(isCompatibleClient(`${SERVER_MAJOR - 1}.9.9`)).to.equal(false);
      expect(isCompatibleClient(undefined)).to.equal(false);
    });
  });
});
