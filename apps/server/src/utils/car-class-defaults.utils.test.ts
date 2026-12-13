import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { getCarClassDefaults } from './car-class-defaults.utils.js';

describe('getCarClassDefaults', () => {
  const known: Array<[number, string, number, number]> = [
    [4074, 'GT3', 120, 3.2],
    [3916, 'GTE', 80, 2.8],
    [67, 'Dallara IR18', 32, 1.8],
    [2523, 'Mazda MX-5 Cup', 40, 2.2],
  ];
  known.forEach(([id, name, tank, burn]) => {
    it(`should return ${tank} L and ${burn} L/lap when the class id is ${id} (${name}) ${TestTypes.UNIT}`, () => {
      expect(getCarClassDefaults(id)).to.deep.equal({
        tankCapacityLiters: tank,
        defaultBurnRatePerLap: burn,
      });
    });
  });

  it(`should return the 60 L, 3.0 L/lap fallback when the class id is unknown ${TestTypes.UNIT}`, () => {
    expect(getCarClassDefaults(999999)).to.deep.equal({
      tankCapacityLiters: 60,
      defaultBurnRatePerLap: 3.0,
    });
  });

  it(`should return the fallback when the class id is 0 ${TestTypes.UNIT}`, () => {
    expect(getCarClassDefaults(0)).to.deep.equal({
      tankCapacityLiters: 60,
      defaultBurnRatePerLap: 3.0,
    });
  });
});
