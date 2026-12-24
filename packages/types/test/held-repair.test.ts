import { expect } from 'chai';
import { heldRepairAt, heldRepairView } from '../src/held-repair.js';

const held = { leftS: 375, optLeftS: 18, seenAt: 1_000_000 };
const at = (secondsLater: number) => heldRepairAt(held, held.seenAt + secondsLater * 1000);

describe('heldRepairAt', () => {
  it('is what was seen at the moment it was seen', () => {
    expect(at(0)).to.deep.equal({ leftS: 375, optLeftS: 18 });
  });

  it('counts the required repair down at 1.0 per second and holds the optional one meanwhile', () => {
    expect(at(5)).to.deep.equal({ leftS: 370, optLeftS: 18 });
    expect(at(375)).to.deep.equal({ leftS: 0, optLeftS: 18 });
  });

  it('then counts the optional repair down', () => {
    expect(at(380)).to.deep.equal({ leftS: 0, optLeftS: 13 });
  });

  it('floors both at 0 and stays there: the clock alone does not say the repair is done', () => {
    expect(at(375 + 18)).to.deep.equal({ leftS: 0, optLeftS: 0 });
    expect(at(10_000)).to.deep.equal({ leftS: 0, optLeftS: 0 });
  });

  it('counts an optional repair alone from the start', () => {
    const optional = { leftS: 0, optLeftS: 53.3, seenAt: 0 };
    expect(heldRepairAt(optional, 10_000)).to.deep.equal({ leftS: 0, optLeftS: 43.3 });
  });

  it('does not run backwards when the clock reads earlier than it was seen', () => {
    expect(at(-5)).to.deep.equal({ leftS: 375, optLeftS: 18 });
  });
});

describe('heldRepairView', () => {
  it('carries the estimate and the values as last seen', () => {
    expect(heldRepairView(held, held.seenAt + 100_000)).to.deep.equal({
      leftS: 275,
      optLeftS: 18,
      seenLeftS: 375,
      seenOptLeftS: 18,
      seenAt: 1_000_000,
    });
  });
});
