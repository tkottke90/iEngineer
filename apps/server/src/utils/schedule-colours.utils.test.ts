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

// WCAG 2.1 relative luminance and contrast ratio, for the palette's accessibility rules below.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The frontend draws a member's initials in the theme's void (#0d0d0d) on their colour, and their outline on the
// panels' surfaces (#151515 to #1c1c1c) (Docs/Specs/schedule-chip-contrast.md). A colour added here must keep both.
describe('SCHEDULE_COLOURS accessibility', () => {
  for (const colour of SCHEDULE_COLOURS) {
    it(`should give ${colour} text contrast of 4.5:1 or more under dark initials ${TestTypes.UNIT}`, () => {
      expect(contrast(colour, '#0d0d0d')).to.be.at.least(4.5);
    });

    it(`should give ${colour} 3:1 or more against the panels as an outline ${TestTypes.UNIT}`, () => {
      expect(contrast(colour, '#151515')).to.be.at.least(3);
      expect(contrast(colour, '#1c1c1c')).to.be.at.least(3);
    });
  }
});
