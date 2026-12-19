import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { pickColour, SCHEDULE_COLOURS } from './schedule-colours.utils.js';

describe('pickColour', () => {
  it(`should give the first colour to the first member ${TestTypes.UNIT}`, () => {
    expect(pickColour([])).to.equal(SCHEDULE_COLOURS[0]);
  });

  it(`should give the first colour nobody has ${TestTypes.UNIT}`, () => {
    expect(pickColour([SCHEDULE_COLOURS[0], SCHEDULE_COLOURS[2]])).to.equal(SCHEDULE_COLOURS[1]);
  });

  it(`should give the least used colour once all are taken ${TestTypes.UNIT}`, () => {
    const taken = [...SCHEDULE_COLOURS, SCHEDULE_COLOURS[0], SCHEDULE_COLOURS[1]];
    expect(pickColour(taken)).to.equal(SCHEDULE_COLOURS[2]);
  });

  it(`should break a tie in palette order ${TestTypes.UNIT}`, () => {
    expect(pickColour([...SCHEDULE_COLOURS])).to.equal(SCHEDULE_COLOURS[0]);
  });

  it(`should have twelve distinct colours ${TestTypes.UNIT}`, () => {
    expect(new Set(SCHEDULE_COLOURS).size).to.equal(12);
  });
});
