import { expect } from 'chai';
import nunjucks from 'nunjucks';
import { OVERLAY_UTILITIES } from '@iracing-engineer/types';
import { TestTypes } from '../../../../test/helpers/test-types.js';
import { FILTERS, hms, CHARTS } from './filters.js';

describe('hms', () => {
  it(`should show hours, minutes and seconds when given 3725 ${TestTypes.UNIT}`, () => {
    expect(hms(3725)).to.equal('01:02:05');
  });

  it(`should drop the fraction and show zero hours when under a minute ${TestTypes.UNIT}`, () => {
    expect(hms(59.9)).to.equal('00:00:59');
  });

  it(`should show 00:00:00 when given zero ${TestTypes.UNIT}`, () => {
    expect(hms(0)).to.equal('00:00:00');
  });

  it(`should keep counting hours past 99 rather than wrapping ${TestTypes.UNIT}`, () => {
    expect(hms(360000)).to.equal('100:00:00');
  });

  it(`should show a dash when negative ${TestTypes.UNIT}`, () => {
    expect(hms(-1)).to.equal('—');
  });

  it(`should show a dash when null ${TestTypes.UNIT}`, () => {
    expect(hms(null)).to.equal('—');
  });

  it(`should show a dash when given a string ${TestTypes.UNIT}`, () => {
    expect(hms('3725' as never)).to.equal('—');
  });
});

// The editor's Utility tab and autocomplete come from the shared catalogue: it must name what the renderer has.
describe('the overlay utilities catalogue', () => {
  const env = new nunjucks.Environment();
  const names = (group: string) =>
    OVERLAY_UTILITIES.filter((u) => u.group === group).map((u) => u.name);

  it(`should list exactly the app's filters as app filters ${TestTypes.UNIT}`, () => {
    expect([...names('app-filters')].sort()).to.deep.equal(Object.keys(FILTERS).sort());
  });

  for (const u of OVERLAY_UTILITIES.filter((e) => e.check)) {
    it(`should give ${u.check!.output} for the ${u.name} example ${TestTypes.UNIT}`, () => {
      const fn = FILTERS[u.name as keyof typeof FILTERS] as (
        v: unknown,
        ...args: unknown[]
      ) => string;
      expect(fn(u.check!.input, ...(u.check!.args ?? []))).to.equal(u.check!.output);
    });
  }

  it(`should list exactly the app's chart functions as charts ${TestTypes.UNIT}`, () => {
    expect([...names('charts')].sort()).to.deep.equal(Object.keys(CHARTS).sort());
  });

  it(`should list only filters Nunjucks has ${TestTypes.UNIT}`, () => {
    expect(
      names('filters').filter((n) => !(n in (env as unknown as { filters: object }).filters)),
    ).to.deep.equal([]);
  });

  it(`should list only tests Nunjucks has ${TestTypes.UNIT}`, () => {
    expect(
      names('tests').filter((n) => !(n in (env as unknown as { tests: object }).tests)),
    ).to.deep.equal([]);
  });

  it(`should list only functions Nunjucks has ${TestTypes.UNIT}`, () => {
    expect(
      names('functions').filter((n) => !(n in (env as unknown as { globals: object }).globals)),
    ).to.deep.equal([]);
  });
});
