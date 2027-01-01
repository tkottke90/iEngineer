import { expect } from 'chai';
import { stub, type SinonStub } from 'sinon';
import { AlertTimes } from './alert-times.js';
import { TestTypes } from '../../../test/helpers/test-types.js';

const T0 = Date.parse('2027-01-02T12:00:00Z');
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('AlertTimes', () => {
  let basis: 'race' | 'plan';
  let samStart: number;
  let car: { onPitRoad: boolean; status: string };
  let lastEntryAt: number;
  let repairLeft: number | null;
  let save: SinonStub;

  const forecast = () => ({
    basis,
    lapTime: { workingMs: 2 * MIN },
    plan: { state: 'on', driftMin: 0 },
    fairShare: { drivers: [] },
    slots: [
      {
        slotNo: 1,
        state: 'running',
        driverId: 1,
        plannedStart: iso(T0),
        start: iso(T0),
        end: iso(samStart),
      },
      {
        slotNo: 2,
        state: 'ahead',
        driverId: 2,
        plannedStart: iso(T0 + 60 * MIN),
        start: iso(samStart),
        end: iso(samStart + 60 * MIN),
      },
    ],
  });

  const context = () => ({
    key: 'k',
    lastEntryAt,
    race: { getSnapshot: () => ({ field: { 3: car } }) },
    pipeline: {
      analysisOf: () => ({
        strategy: {
          snapshot: () => ({
            pit: { nextStop: { lapsToGo: 7 }, heldRepair: null, service: { repairLeft } },
          }),
        },
      }),
    },
  });

  const timesAt = (now: number, alertTimes: unknown = null) =>
    new AlertTimes({
      forecast: { forecastFor: async () => forecast() as never },
      race: async () => ({ key: 'k', carIdx: 3 }) as never,
      session: () => context() as never,
      save,
    }).timesFor({ id: 9, ownerId: 1, stintMin: 60, alertTimes }, now);

  const held = {
    key: 'k',
    at: iso(T0 + 20 * MIN),
    slots: [{ slotNo: 2, start: iso(T0 + 65 * MIN), end: iso(T0 + 125 * MIN) }],
  };

  beforeEach(() => {
    basis = 'race';
    samStart = T0 + 100 * MIN;
    car = { onPitRoad: false, status: 'racing' };
    lastEntryAt = T0 + 30 * MIN;
    repairLeft = null;
    save = stub().resolves();
  });

  const samOf = (times: Awaited<ReturnType<typeof timesAt>>) => times.slots[1]!.start;

  it(`should follow and save the live forecast while the car runs ${TestTypes.UNIT}`, async () => {
    const times = await timesAt(T0 + 30 * MIN, held);

    expect(times).to.include({ source: 'live', stopInLaps: 7, inPits: false });
    expect(samOf(times)).to.equal(T0 + 100 * MIN);
    expect(save.calledOnce).to.equal(true);
  });

  it(`should hold the last good times through a dropout ${TestTypes.UNIT}`, async () => {
    const times = await timesAt(T0 + 40 * MIN, held);

    expect(times.source).to.equal('held');
    expect(samOf(times)).to.equal(T0 + 65 * MIN);
    expect(times.staleSince?.toISOString()).to.equal(held.at);
    expect(save.called).to.equal(false);
  });

  it(`should hold them while the car is in the pits, adding a timed repair ${TestTypes.UNIT}`, async () => {
    car.onPitRoad = true;
    repairLeft = 300;

    const times = await timesAt(T0 + 30 * MIN, held);

    // Last good at +20, back at +35: fifteen minutes lost.
    expect(times).to.include({ source: 'held', inPits: true, staleSince: null });
    expect(samOf(times)).to.equal(T0 + 80 * MIN);
  });

  it(`should keep a repair's delay once the game stops reporting it ${TestTypes.UNIT}`, async () => {
    car.onPitRoad = true;

    const times = await timesAt(T0 + 40 * MIN, { ...held, backAt: iso(T0 + 35 * MIN) });

    expect(samOf(times)).to.equal(T0 + 80 * MIN);
  });

  it(`should ignore times held from another race ${TestTypes.UNIT}`, async () => {
    expect((await timesAt(T0 + 40 * MIN, { ...held, key: 'other' })).source).to.equal('plan');
  });

  it(`should use the planned times when the car never ran ${TestTypes.UNIT}`, async () => {
    const times = await timesAt(T0 + 40 * MIN);

    expect(times.source).to.equal('plan');
    expect(samOf(times)).to.equal(T0 + 60 * MIN);
  });

  it(`should follow the plan before the race ${TestTypes.UNIT}`, async () => {
    basis = 'plan';

    expect((await timesAt(T0)).source).to.equal('plan');
  });
});
