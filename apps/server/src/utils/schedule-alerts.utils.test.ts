import { expect } from 'chai';
import type { ScheduleAlertRow } from '../dao/schedule-alerts.dao.js';
import { dueAlerts, type AlertInput, type AlertSlot } from './schedule-alerts.utils.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const MIN = 60_000;
const T0 = Date.parse('2027-01-02T12:00:00Z');
const ALEX = 1;
const SAM = 2;

/** Alex drives slot 1 (running) from T0, Sam slots 2 and 3 from T0+60. */
const slots = (samStart = T0 + 60 * MIN): AlertSlot[] => [
  { slotNo: 1, state: 'running', driverId: ALEX, start: T0, end: samStart },
  { slotNo: 2, state: 'ahead', driverId: SAM, start: samStart, end: samStart + 60 * MIN },
  {
    slotNo: 3,
    state: 'ahead',
    driverId: SAM,
    start: samStart + 60 * MIN,
    end: samStart + 120 * MIN,
  },
];

const row = (over: Partial<ScheduleAlertRow> = {}): ScheduleAlertRow =>
  ({
    id: 1,
    scheduleId: 9,
    userId: SAM,
    kind: 'turn',
    slots: [2, 3],
    announcedStart: new Date(T0 + 60 * MIN),
    shownStart: new Date(T0 + 60 * MIN),
    shownAt: new Date(T0 + 50 * MIN),
    channelId: 'c',
    messageId: 'm',
    attempts: 0,
    sentAt: new Date(T0 + 50 * MIN),
    ackedAt: null,
    replacedAt: null,
    ...over,
  }) as ScheduleAlertRow;

const plan = (
  entries: [number, number][] = [
    [1, ALEX],
    [2, SAM],
    [3, SAM],
  ],
) => new Map(entries);

const due = (over: Partial<AlertInput> = {}) =>
  dueAlerts({
    slots: slots(),
    planned: plan(),
    source: 'live',
    rows: [],
    leadMinOf: () => 10,
    offPlanMin: 10,
    lapMs: 2 * MIN,
    stopInLaps: null,
    inPits: false,
    now: T0 + 30 * MIN,
    ...over,
  });

const brief = (actions: ReturnType<typeof due>) =>
  actions.map((a) => (a.type === 'send' ? `send ${a.kind}` : a.type));

describe('dueAlerts', () => {
  it(`should not announce the rest of a stint already under way ${TestTypes.UNIT}`, () => {
    const double: AlertSlot[] = [
      { slotNo: 1, state: 'running', driverId: SAM, start: T0, end: T0 + 60 * MIN },
      { slotNo: 2, state: 'ahead', driverId: SAM, start: T0 + 60 * MIN, end: T0 + 120 * MIN },
    ];

    expect(due({ slots: double, now: T0 + 55 * MIN })).to.deep.equal([]);
  });

  it(`should send nothing before the lead time ${TestTypes.UNIT}`, () => {
    expect(due()).to.deep.equal([]);
  });

  it(`should send one turn alert for a double stint, at the lead time ${TestTypes.UNIT}`, () => {
    const actions = due({ now: T0 + 50 * MIN });

    expect(actions).to.have.length(1);
    expect(actions[0]).to.include({ type: 'send', kind: 'turn', userId: SAM, fromUserId: ALEX });
  });

  it(`should still send an overdue alert after a restart, but not once the turn started ${TestTypes.UNIT}`, () => {
    expect(brief(due({ now: T0 + 55 * MIN }))).to.include('send turn');
    expect(due({ now: T0 + 62 * MIN, source: 'plan' })).to.deep.equal([]);
  });

  it(`should not repeat a sent alert ${TestTypes.UNIT}`, () => {
    expect(due({ rows: [row()], now: T0 + 52 * MIN })).to.deep.equal([]);
  });

  it(`should never repost one a restart cut short ${TestTypes.UNIT}`, () => {
    const cut = row({ sentAt: null, messageId: null });
    expect(due({ rows: [cut], now: T0 + 52 * MIN })).to.deep.equal([]);
  });

  it(`should retry a failed post until the third attempt ${TestTypes.UNIT}`, () => {
    const failed = (attempts: number) => [row({ sentAt: null, messageId: null, attempts })];

    expect(brief(due({ rows: failed(2), now: T0 + 52 * MIN }))).to.deep.equal(['retry']);
    expect(due({ rows: failed(3), now: T0 + 52 * MIN })).to.deep.equal([]);
  });

  it(`should edit quietly for a move within the threshold ${TestTypes.UNIT}`, () => {
    const actions = due({ rows: [row()], slots: slots(T0 + 70 * MIN), now: T0 + 55 * MIN });

    expect(brief(actions)).to.deep.equal(['edit']);
  });

  it(`should post a new alert for a move past the threshold ${TestTypes.UNIT}`, () => {
    const actions = due({ rows: [row()], slots: slots(T0 + 71 * MIN), now: T0 + 55 * MIN });

    expect(actions).to.have.length(1);
    expect(actions[0]).to.include({ type: 'send', kind: 'turn' });
    expect((actions[0] as { replaces: unknown[] }).replaces).to.have.length(1);
  });

  it(`should never ping for a move while the times are held ${TestTypes.UNIT}`, () => {
    const actions = due({
      rows: [row()],
      slots: slots(T0 + 90 * MIN),
      source: 'held',
      now: T0 + 55 * MIN,
    });

    expect(brief(actions)).to.deep.equal(['edit']);
  });

  it(`should tell a member who lost the turn, and alert the new driver ${TestTypes.UNIT}`, () => {
    const swapped = slots().map((s) => (s.driverId === SAM ? { ...s, driverId: 3 } : s));

    const actions = due({
      rows: [row()],
      slots: swapped,
      planned: plan([
        [1, ALEX],
        [2, 3],
        [3, 3],
      ]),
      now: T0 + 52 * MIN,
    });

    expect(brief(actions)).to.deep.equal(['cancel', 'send turn']);
  });

  it(`should leave a sent alert alone once the turn is under way ${TestTypes.UNIT}`, () => {
    const underway: AlertSlot[] = slots().map((s) => ({
      ...s,
      state: s.slotNo === 1 ? 'done' : s.slotNo === 2 ? 'running' : 'ahead',
    }));

    expect(due({ rows: [row()], slots: underway, now: T0 + 75 * MIN })).to.deep.equal([]);
  });

  it(`should send the handover two laps before the slot ends ${TestTypes.UNIT}`, () => {
    expect(due({ rows: [row()], now: T0 + 55 * MIN })).to.deep.equal([]);
    const actions = due({ rows: [row()], now: T0 + 56 * MIN });

    expect(actions[0]).to.include({ kind: 'handover', box: true, fromUserId: ALEX });
  });

  it(`should follow the fuel-based stop when it falls in the slot ${TestTypes.UNIT}`, () => {
    const early = due({ rows: [row()], stopInLaps: 2, now: T0 + 43 * MIN });
    const later = due({ rows: [row()], stopInLaps: 5, now: T0 + 57 * MIN });

    expect(brief(early)).to.deep.equal(['send handover']);
    expect(later).to.deep.equal([]);
  });

  it(`should skip the handover once acknowledged ${TestTypes.UNIT}`, () => {
    const acked = row({ ackedAt: new Date(T0 + 51 * MIN) });

    expect(due({ rows: [acked], now: T0 + 57 * MIN, inPits: true })).to.deep.equal([]);
  });

  it(`should warn at once on a pit entry in the last slot, without using up the handover ${TestTypes.UNIT}`, () => {
    const pitted = due({ rows: [row()], inPits: true, source: 'held', now: T0 + 40 * MIN });
    expect(brief(pitted)).to.deep.equal(['send early_pit']);

    const after = [row(), row({ id: 2, kind: 'early_pit' })];
    expect(brief(due({ rows: after, now: T0 + 57 * MIN }))).to.deep.equal(['send handover']);
  });

  it(`should word a handover on planned times with the time ${TestTypes.UNIT}`, () => {
    const actions = due({ rows: [row()], source: 'plan', now: T0 + 57 * MIN });

    expect(actions[0]).to.include({ kind: 'handover', box: false });
  });

  /** Alex took a drive-through: the stint after it is numbered slot 2, which the plan gave Sam. */
  const droveThrough: AlertSlot[] = [
    { slotNo: 1, state: 'done', driverId: ALEX, start: T0, end: T0 + 55 * MIN },
    { slotNo: 2, state: 'running', driverId: ALEX, start: T0 + 55 * MIN, end: T0 + 115 * MIN },
    { slotNo: 3, state: 'ahead', driverId: SAM, start: T0 + 115 * MIN, end: T0 + 175 * MIN },
  ];

  it(`should keep the incoming driver's alert through a drive-through ${TestTypes.UNIT}`, () => {
    expect(due({ rows: [row()], slots: droveThrough, now: T0 + 57 * MIN })).to.deep.equal([]);
  });

  it(`should still call them in for the next stop after a drive-through ${TestTypes.UNIT}`, () => {
    const actions = due({ rows: [row()], slots: droveThrough, stopInLaps: 2, now: T0 + 60 * MIN });

    expect(brief(actions)).to.deep.equal(['send handover']);
  });

  it(`should warn of a stop that has closed the outgoing stint ${TestTypes.UNIT}`, () => {
    const stopped: AlertSlot[] = slots().map((s) => ({
      ...s,
      state: s.slotNo === 1 ? 'done' : s.state,
    }));
    const actions = due({
      rows: [row()],
      slots: stopped,
      inPits: true,
      source: 'held',
      now: T0 + 40 * MIN,
    });

    expect(brief(actions)).to.deep.equal(['send early_pit']);
  });

  it(`should not call a fuel stop in mid-stint a handover ${TestTypes.UNIT}`, () => {
    expect(due({ rows: [row()], stopInLaps: 2, now: T0 + 25 * MIN })).to.deep.equal([]);
  });

  it(`should keep an alert whose slot drops off the forecast ${TestTypes.UNIT}`, () => {
    expect(due({ rows: [row()], slots: slots().slice(0, 1), now: T0 + 52 * MIN })).to.deep.equal(
      [],
    );
  });

  it(`should send the handover on planned times past the first turn ${TestTypes.UNIT}`, () => {
    // Before a race is tracked every slot reads as ahead, those long past included.
    const planned: AlertSlot[] = slots().map((s) => ({ ...s, state: 'ahead' }));

    const actions = due({ rows: [row()], slots: planned, source: 'plan', now: T0 + 57 * MIN });

    expect(brief(actions)).to.deep.equal(['send handover']);
  });

  it(`should not re-ping while the driver runs past their stint ${TestTypes.UNIT}`, () => {
    // The running slot cannot end in the past, so its end, and every later start, slides with the clock.
    const overrun = (now: number) => slots(now);

    for (const now of [T0 + 72 * MIN, T0 + 85 * MIN]) {
      expect(
        due({
          rows: [row({ kind: 'turn' }), row({ id: 2, kind: 'handover' })],
          slots: overrun(now),
          now,
        }),
      ).to.deep.equal([]);
    }
  });

  it(`should give the race's first turn no handover ${TestTypes.UNIT}`, () => {
    const opening: AlertSlot[] = [
      { slotNo: 1, state: 'ahead', driverId: SAM, start: T0, end: T0 + 60 * MIN },
    ];

    expect(brief(due({ slots: opening, source: 'plan', now: T0 - MIN }))).to.deep.equal([
      'send turn',
    ]);
  });
});
