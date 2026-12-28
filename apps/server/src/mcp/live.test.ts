import { LIVE_STRATEGY_FIELDS, type StrategySnapshot } from '@iracing-engineer/types';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { strategyView } from './live.js';

const snapshot = (over: Partial<StrategySnapshot['pit']> = {}) =>
  ({
    onPitRoad: false,
    fuel: { raceLapsRemaining: 12, raceLapsEstimated: true, confidence: 'high' },
    pit: {
      recommendation: {
        fuelNeeded: 30,
        suggestedAdd: 12,
        canFinishWithoutStop: false,
        marginLaps: -3,
        needsAdditionalStops: false,
        safetyMarginLaps: 1,
        assumptions: [],
        missing: [],
      },
      service: {
        pitSvFuel: 12,
        tiresRequested: { lf: true, rf: true, lr: true, rr: true },
        fuelFill: true,
        fastRepair: false,
        windshieldTearoff: false,
        repairLeft: null,
        optRepairLeft: null,
      },
      lastStop: null,
      ...over,
    },
  }) as unknown as StrategySnapshot;

/** The value paths of an object, lists as one value. */
const paths = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([key, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? paths(v, `${prefix}${key}.`) : prefix + key,
  );

describe('live strategy', () => {
  it(`should describe every value it answers ${TestTypes.UNIT}`, () => {
    const view = strategyView(
      snapshot({
        lastStop: { lap: 8, durationS: 41, fuelAdded: 20, serviced: true } as never,
      }),
      true,
    );

    expect(paths(view)).to.have.members(LIVE_STRATEGY_FIELDS.map((f) => f.path));
  });

  it(`should put the requested tyres in words ${TestTypes.UNIT}`, () => {
    const tires = (lf: boolean, rr: boolean, rest = false) =>
      strategyView(
        snapshot({
          service: { tiresRequested: { lf, rf: rest, lr: rest, rr } } as never,
        }),
        false,
      ).service.tires;

    expect(tires(true, true, true)).to.equal('all four');
    expect(tires(false, false)).to.equal('none');
    expect(tires(true, true)).to.equal('left front, right rear');
  });

  it(`should show the held repair time once the game stops reporting it ${TestTypes.UNIT}`, () => {
    const view = strategyView(
      snapshot({ heldRepair: { leftS: 55, optLeftS: 10 } as never }),
      false,
    );

    expect(view.service).to.include({ repairSeconds: 55, optionalRepairSeconds: 10 });
  });
});
