import { expect } from 'chai';
import { parseShotContent, resolveShotCar } from '../src/shots.js';
import type { RaceState } from '../src/race-state.js';

const car = (carIdx: number, carNumber: string, classPosition: number, carClassId = 1) =>
  ({ carIdx, carNumber, classPosition, position: carIdx, carClassId }) as never;

const race = (heroIdx: number | null) => {
  const field = { 1: car(1, '12', 1), 2: car(2, '7', 2), 3: car(3, '22', 3), 4: car(4, '9', 1, 2) };
  return {
    field,
    hero: heroIdx === null ? null : field[heroIdx as 1],
  } as unknown as Pick<RaceState, 'field' | 'hero'>;
};
const NUMBERS = new Set(['12', '7', '22', '9']);

describe('resolveShotCar', () => {
  for (const [role, carNumber] of [
    ['us', '7'],
    ['ahead', '12'],
    ['behind', '22'],
    ['leader', '12'],
  ] as const) {
    it(`finds ${role}`, () => {
      expect(resolveShotCar({ role }, race(2), NUMBERS)).to.deep.equal({ carNumber });
    });
  }

  it('says why there is no such car', () => {
    expect(resolveShotCar({ role: 'ahead' }, race(1), NUMBERS)).to.deep.equal({
      reason: 'No car ahead in class',
    });
    expect(resolveShotCar({ role: 'us' }, race(null), NUMBERS)).to.have.property('reason');
    expect(resolveShotCar({ number: '99' }, race(2), NUMBERS)).to.deep.equal({
      reason: 'Car #99 is not in this session',
    });
  });
});

describe('parseShotContent', () => {
  const obs = { scene: 'Pit Lane' };
  const camera = { groupName: 'Pit Lane', car: { role: 'us' } };

  it('keeps only the contract fields', () => {
    expect(parseShotContent({ obs: { ...obs, extra: 1 }, camera: null, more: 2 })).to.deep.equal({
      obs,
      camera: null,
    });
    expect(parseShotContent({ camera })).to.deep.equal({ obs: null, camera });
  });

  for (const [name, bad] of [
    ['neither side', { obs: null, camera: null }],
    ['a bad side beside a good one', { obs, camera: { groupName: 'TV1', car: { role: 'x' } } }],
    ['a bad car number', { camera: { groupName: 'TV1', car: { number: '1234' } } }],
    ['a fractional duration', { obs: { scene: 'a', durationMs: 1.5 } }],
    ['not an object', 'shot'],
  ] as const) {
    it(`refuses ${name}`, () => expect(parseShotContent(bad)).to.equal(null));
  }
});
