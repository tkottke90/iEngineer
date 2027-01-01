import { expect } from 'chai';
import type { ScheduleAlertRow } from '../dao/schedule-alerts.dao.js';
import { planUpdate, type Announced, type PlanUpdateInput } from './plan-updates.utils.js';
import type { AlertSlot } from './schedule-alerts.utils.js';
import { TestTypes } from '../../test/helpers/test-types.js';

const MIN = 60_000;
const T0 = Date.parse('2027-01-02T12:00:00Z');
const ALEX = 1;
const SAM = 2;
const NOW = T0 - 24 * 60 * MIN;

const slot = (slotNo: number, shiftMin = 0, state: AlertSlot['state'] = 'ahead'): AlertSlot => ({
  slotNo,
  state,
  driverId: null,
  start: T0 + (slotNo - 1) * 60 * MIN + shiftMin * MIN,
  end: T0 + slotNo * 60 * MIN + shiftMin * MIN,
});

const positions = (sam = 2) => [
  { slotNo: 1, role: 'driver', userId: ALEX },
  { slotNo: sam, role: 'driver', userId: SAM },
];

const base: PlanUpdateInput = {
  snapshot: null,
  positions: positions(),
  slots: [slot(1), slot(2), slot(3)],
  source: 'plan',
  raceStarted: false,
  off: null,
  planShort: [],
  raceShort: [],
  offPlanMin: 10,
  lastEditAt: null,
  turnAlerts: [],
  leadMinOf: () => 10,
  now: NOW,
};

/** What the team knows after being told the plan as it stands. */
const told = (): Announced => planUpdate(base).kept;

const update = (over: Partial<PlanUpdateInput> = {}) =>
  planUpdate({ ...base, snapshot: told(), ...over });

const itemsOf = (result: ReturnType<typeof update>, userId: number) =>
  result.news?.members.find((m) => m.userId === userId)?.items.map((i) => i.type) ?? [];

describe('planUpdate', () => {
  it(`should record the plan without announcing it ${TestTypes.UNIT}`, () => {
    const first = planUpdate(base);

    expect(first.news).to.equal(null);
    expect(first.kept.slots['2']).to.include({ driver: SAM });
  });

  it(`should say who gained and lost a slot ${TestTypes.UNIT}`, () => {
    const result = update({ positions: positions(3) });

    expect(itemsOf(result, SAM)).to.deep.equal(['lost', 'gained']);
    expect(itemsOf(result, ALEX)).to.deep.equal([]);
  });

  it(`should say nothing once an edit is undone ${TestTypes.UNIT}`, () => {
    expect(update().news).to.equal(null);
  });

  it(`should wait for two quiet minutes and ten since the last update ${TestTypes.UNIT}`, () => {
    const edit = { positions: positions(3) };

    expect(update({ ...edit, lastEditAt: NOW - MIN }).news).to.equal(null);
    const recent = { ...told(), at: new Date(NOW - 5 * MIN).toISOString() };
    expect(update({ ...edit, snapshot: recent }).news).to.equal(null);
    expect(update({ ...edit, lastEditAt: NOW - 3 * MIN }).news).to.not.equal(null);
  });

  it(`should not count the change as told until it is sent ${TestTypes.UNIT}`, () => {
    const result = update({ positions: positions(3), lastEditAt: NOW });

    expect(result.kept.slots['2']).to.include({ driver: SAM });
  });

  it(`should report a move past the threshold, letting small ones add up ${TestTypes.UNIT}`, () => {
    const small = update({ slots: [slot(1), slot(2, 6), slot(3)] });
    expect(small.news).to.equal(null);

    const more = update({ snapshot: small.kept, slots: [slot(1), slot(2, 12), slot(3)] });
    expect(itemsOf(more, SAM)).to.deep.equal(['moved']);
  });

  it(`should report no move while a driver runs past their stint ${TestTypes.UNIT}`, () => {
    // Sam drives slot 3, beyond any turn alert: its start slides with the overrunning slot before it.
    const before = planUpdate({ ...base, positions: positions(3) }).kept;
    const now = T0 + 150 * MIN;
    const overrun = [
      { ...slot(2, 0, 'running'), end: now },
      { ...slot(3), start: now + 60 * MIN, end: now + 120 * MIN },
    ];

    const result = update({
      snapshot: before,
      positions: positions(3),
      slots: overrun,
      source: 'live',
      now,
    });

    expect(result.news).to.equal(null);
  });

  it(`should report no move while the times are held ${TestTypes.UNIT}`, () => {
    expect(update({ slots: [slot(1), slot(2, 40)], source: 'held' }).news).to.equal(null);
  });

  it(`should leave a move to the turn alert that announces it ${TestTypes.UNIT}`, () => {
    const alert = {
      kind: 'turn',
      userId: SAM,
      slots: [2],
      sentAt: new Date(NOW),
      replacedAt: null,
    };

    const result = update({
      slots: [slot(1), slot(2, 30)],
      turnAlerts: [alert as unknown as ScheduleAlertRow],
    });

    expect(result.news).to.equal(null);
    expect(result.kept.slots['2']!.start).to.equal(new Date(slot(2, 30).start).toISOString());
  });

  it(`should never report a slot that has started ${TestTypes.UNIT}`, () => {
    const result = update({ positions: positions(1), slots: [slot(1, 0, 'running'), slot(2)] });

    expect(
      result.news!.members.flatMap((m) => m.items.map((i) => 'slotNo' in i && i.slotNo)),
    ).to.deep.equal([2]);
  });

  const short = [{ userId: SAM, laps: 41, needed: 52 }];

  /** Alex spots slot 2, which Sam drives and has had a turn alert for. */
  const spotted = [...positions(), { slotNo: 2, role: 'spotter', userId: ALEX }];
  const alerted = {
    kind: 'turn',
    userId: SAM,
    slots: [2],
    sentAt: new Date(NOW),
    replacedAt: null,
  } as unknown as ScheduleAlertRow;

  it(`should still tell the spotter of a move the driver's alert covers ${TestTypes.UNIT}`, () => {
    const before = planUpdate({ ...base, positions: spotted }).kept;
    const moved = {
      snapshot: before,
      positions: spotted,
      slots: [slot(1), slot(2, 30)],
      turnAlerts: [alerted],
    };

    const waiting = update({ ...moved, lastEditAt: NOW });
    const later = update({ ...moved, snapshot: waiting.kept });

    expect(itemsOf(later, ALEX)).to.deep.equal(['moved']);
    expect(itemsOf(later, SAM)).to.deep.equal([]);
  });

  it(`should tell who keeps their place of a move, when another leaves the slot ${TestTypes.UNIT}`, () => {
    const before = planUpdate({ ...base, positions: spotted }).kept;

    const result = update({ snapshot: before, slots: [slot(1), slot(2, 60)] });

    expect(itemsOf(result, ALEX)).to.deep.equal(['lost']);
    expect(itemsOf(result, SAM)).to.deep.equal(['moved']);
  });

  it(`should not report a slot whose time has passed, linked or not ${TestTypes.UNIT}`, () => {
    const result = update({ positions: [positions()[1]!], now: T0 + 30 * MIN });

    expect(result.news).to.equal(null);
  });

  it(`should start the shortfall clock again after a stop ${TestTypes.UNIT}`, () => {
    const race = { raceStarted: true, source: 'live' as const, raceShort: short };
    const first = update(race).kept;
    const stopped = update({ ...race, source: 'held', snapshot: first, now: NOW + 5 * MIN }).kept;

    expect(update({ ...race, snapshot: stopped, now: NOW + 11 * MIN }).news).to.equal(null);
  });

  const off = { state: 'off' as const, driftMin: 18, stoppedSince: null };

  it(`should announce off plan at once, and only once ${TestTypes.UNIT}`, () => {
    const result = update({ off, lastEditAt: NOW, source: 'live' });

    expect(result.news?.off).to.deep.equal({ driftMin: 18, stoppedMin: null });
    expect(update({ off, snapshot: result.sent }).news).to.equal(null);
  });

  it(`should say how long a stopped car has been stopped ${TestTypes.UNIT}`, () => {
    const result = update({ off: { ...off, stoppedSince: NOW - 12 * MIN }, source: 'held' });

    expect(result.news?.off?.stoppedMin).to.equal(12);
  });

  it(`should count off plan again only after ten minutes back on ${TestTypes.UNIT}`, () => {
    const on = { ...off, state: 'on' as const };
    const sent = update({ off }).sent;
    const backOn = update({ off: on, snapshot: sent }).kept;
    const hover = update({
      off,
      snapshot: update({ off: on, snapshot: backOn, now: NOW + 5 * MIN }).kept,
      now: NOW + 6 * MIN,
    });
    expect(hover.news).to.equal(null);

    const settled = update({ off: on, snapshot: backOn, now: NOW + 11 * MIN }).kept;
    expect(update({ off, snapshot: settled, now: NOW + 12 * MIN }).news?.off).to.not.equal(null);
  });

  it(`should flag a plan that is short of fair share once ${TestTypes.UNIT}`, () => {
    const first = planUpdate({ ...base, planShort: short });

    expect(itemsOf(first, SAM)).to.deep.equal(['short']);
    expect(update({ planShort: short, snapshot: first.sent }).news).to.equal(null);
  });

  it(`should flag a race shortfall after ten minutes without a break ${TestTypes.UNIT}`, () => {
    const race = { raceStarted: true, source: 'live' as const, raceShort: short };
    const start = update(race);
    expect(start.news).to.equal(null);

    const recovered = update({ ...race, raceShort: [], snapshot: start.kept, now: NOW + 5 * MIN });
    expect(update({ ...race, snapshot: recovered.kept, now: NOW + 11 * MIN }).news).to.equal(null);
    const later = update({ ...race, snapshot: start.kept, now: NOW + 10 * MIN });
    expect(itemsOf(later, SAM)).to.deep.equal(['short']);
  });
});
