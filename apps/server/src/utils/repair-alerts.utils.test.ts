import type { ActualIncident, ActualStop } from '@iracing-engineer/types';
import { expect } from 'chai';
import { repairActions, type RepairAsk, type RepairInput } from './repair-alerts.utils.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const MIN = 60_000;
const T0 = Date.parse('2027-01-02T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const stop = (over: Partial<ActualStop> = {}): ActualStop => ({
  lap: 10,
  enteredAt: iso(T0),
  exitedAt: null,
  durationS: 660,
  kind: 'repair',
  repair: { certainty: 'probable', leftS: null, optLeftS: null },
  change: null,
  manual: null,
  ...over,
});

const incident = (costS = 660) =>
  ({ startedAt: iso(T0 - MIN), endedAt: null, costS }) as ActualIncident;

const ask = (over: Partial<RepairAsk> = {}): RepairAsk => ({
  enteredAt: iso(T0),
  channelId: 'c',
  messageId: 'm',
  attempts: 0,
  shown: '',
  finished: false,
  finishAttempts: 0,
  ...over,
});

const due = (over: Partial<RepairInput> = {}) =>
  repairActions({
    stops: [stop()],
    incidents: [incident()],
    offPlan: true,
    offPlanMin: 10,
    asks: [],
    now: T0 + 11 * MIN,
    ...over,
  }).map((a) => a.type);

const manual = { by: 'Sam', at: iso(T0 + 12 * MIN) };

describe('repairActions', () => {
  it(`should ask about a costly repair once the schedule is off plan ${TestTypes.UNIT}`, () => {
    expect(due()).to.deep.equal(['ask']);
    expect(due({ offPlan: false })).to.deep.equal([]);
    expect(due({ incidents: [incident(500)] })).to.deep.equal([]);
    expect(due({ stops: [stop({ repair: null, kind: 'ordinary' })] })).to.deep.equal([]);
  });

  it(`should watch, not ask about, one already marked a repair by hand ${TestTypes.UNIT}`, () => {
    expect(due({ stops: [stop({ manual })] })).to.deep.equal(['watch']);
    expect(due({ stops: [stop({ manual, repair: null, kind: 'ordinary' })] })).to.deep.equal([]);
  });

  it(`should report the finish of one it only watched ${TestTypes.UNIT}`, () => {
    const out = stop({ exitedAt: iso(T0 + 12 * MIN), manual });
    const watched = ask({ messageId: null, quiet: true });

    expect(due({ asks: [watched], stops: [stop({ manual })] })).to.deep.equal([]);
    expect(due({ asks: [watched], stops: [out], now: T0 + 13 * MIN })).to.deep.equal(['finish']);
  });

  it(`should ask once, even when the record's entry time differs ${TestTypes.UNIT}`, () => {
    expect(due({ asks: [ask({ enteredAt: iso(T0 + 3000) })] })).to.deep.equal([]);
  });

  it(`should not post a backlog ${TestTypes.UNIT}`, () => {
    const old = stop({ exitedAt: iso(T0 + 12 * MIN) });

    expect(due({ stops: [old], now: T0 + 30 * MIN })).to.deep.equal([]);
    expect(due({ stops: [old], now: T0 + 20 * MIN })).to.deep.equal(['ask']);
  });

  it(`should update the message when the answer changes ${TestTypes.UNIT}`, () => {
    expect(due({ asks: [ask()], stops: [stop({ manual })] })).to.deep.equal(['edit']);
  });

  it(`should report the finish of a stop still counted as a repair ${TestTypes.UNIT}`, () => {
    const out = stop({ exitedAt: iso(T0 + 12 * MIN) });

    expect(due({ asks: [ask()], stops: [out], offPlan: false, now: T0 + 13 * MIN })).to.deep.equal([
      'finish',
    ]);
    expect(due({ asks: [ask({ finished: true })], stops: [out] })).to.deep.equal([]);
    const cleared = stop({ exitedAt: out.exitedAt, repair: null, manual });
    expect(due({ asks: [ask()], stops: [cleared], now: T0 + 13 * MIN })).to.deep.equal(['edit']);
  });

  it(`should retry a failed question until the third attempt ${TestTypes.UNIT}`, () => {
    const failed = (attempts: number) => [ask({ messageId: null, attempts })];

    expect(due({ asks: failed(2) })).to.deep.equal(['retry']);
    expect(due({ asks: failed(3) })).to.deep.equal([]);
    expect(due({ asks: failed(0) })).to.deep.equal([]);
  });
});
