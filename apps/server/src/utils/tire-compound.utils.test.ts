import { expect } from 'chai';
import type { SessionEvent } from '@iracing-engineer/types';
import { TestTypes } from '../../test/helpers/test-types.js';
import { compoundName } from './tire-compound.utils.js';

const info = {
  tire_compounds: [
    { index: 0, name: 'Hard' },
    { index: 1, name: 'Wet' },
  ],
} as unknown as SessionEvent;

describe('compoundName', () => {
  it(`should name a known index ${TestTypes.UNIT}`, () => {
    expect(compoundName(1, info)).to.equal('Wet');
  });

  it(`should name index 0 ${TestTypes.UNIT}`, () => {
    expect(compoundName(0, info)).to.equal('Hard');
  });

  it(`should return null for an index the session does not list ${TestTypes.UNIT}`, () => {
    expect(compoundName(3, info)).to.equal(null);
  });

  it(`should return null for a negative index ${TestTypes.UNIT}`, () => {
    expect(compoundName(-1, info)).to.equal(null);
  });

  it(`should return null for a missing index ${TestTypes.UNIT}`, () => {
    expect(compoundName(undefined, info)).to.equal(null);
  });

  it(`should return null when the session event has no compound list (an older client) ${TestTypes.UNIT}`, () => {
    expect(compoundName(0, { active: true } as unknown as SessionEvent)).to.equal(null);
  });

  it(`should return null without a session event ${TestTypes.UNIT}`, () => {
    expect(compoundName(0, null)).to.equal(null);
  });
});
