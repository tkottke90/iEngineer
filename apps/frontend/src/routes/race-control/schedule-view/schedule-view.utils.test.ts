import type { ForecastSlot, PlanWarning, SchedulePosition } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { detail } from '@/testing/schedules';
import {
  barsOf,
  countdownText,
  diffText,
  driftText,
  hmsText,
  nameOf,
  plannedEndOf,
} from './schedule-view.utils';

const T0 = Date.parse('2027-01-23T12:00:00.000Z');

describe('schedule view helpers', () => {
  it('says how far the forecast runs from the plan, and nothing within a minute', () => {
    expect(driftText(6)).toBe('Behind plan +6 min');
    expect(driftText(-2)).toBe('Ahead of plan −2 min');
    expect(driftText(1)).toBe(null);
    expect(driftText(-1)).toBe(null);
    expect(driftText(null)).toBe(null);
  });

  it('writes a difference from the plan', () => {
    expect([diffText(4), diffText(-3), diffText(0)]).toEqual(['+4 min', '−3 min', 'on time']);
  });

  it('writes a span as hours, minutes and seconds, never below zero', () => {
    expect(hmsText(19 * 3_600_000 + 55 * 60_000)).toBe('19:55:00');
    expect(hmsText(65_500)).toBe('0:01:05');
    expect(hmsText(-5000)).toBe('0:00:00');
  });

  it('counts down to a time in minutes, then hours', () => {
    const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
    expect(countdownText(at(42), T0)).toBe('in 42 min');
    expect(countdownText(at(65), T0)).toBe('in 1 h 05 min');
    expect(countdownText(at(0.4), T0)).toBe('now');
    expect(countdownText(at(-10), T0)).toBe('now');
  });

  it('names a member, someone not on the roster, or nobody', () => {
    const d = detail();
    expect([nameOf(d, 2), nameOf(d, 99), nameOf(d, null)]).toEqual(['Ben', 'Someone', null]);
  });

  it("finds a slot's planned end from the start time and the plan's own slots", () => {
    const d = detail({ startsAt: '2027-01-23T12:00:00.000Z' });
    expect(plannedEndOf(d, 2)).toBe('2027-01-23T16:00:00.000Z');
    const retimed = { ...d, slotPlan: [{ n: 1, startMin: 0, endMin: 150 }] };
    expect(plannedEndOf(retimed, 1)).toBe('2027-01-23T14:30:00.000Z');
    expect(plannedEndOf(detail(), 1)).toBe(null);
  });
});

describe('barsOf', () => {
  const at = (min: number) => T0 + min * 60_000;
  const iso = (min: number) => new Date(at(min)).toISOString();
  // Three 2 h slots from 12:00Z; the race runs to 18:20, 6 min late in slot 2, so a short slot is added at the end.
  const d = detail({ startsAt: iso(0) });
  const positions: SchedulePosition[] = [
    { slotNo: 1, role: 'driver', userId: 1 },
    { slotNo: 2, role: 'driver', userId: 2 },
    { slotNo: 3, role: 'spotter', userId: 2 },
  ];
  const slot = (
    slotNo: number,
    state: ForecastSlot['state'],
    from: number,
    to: number,
    driverId: number | null,
  ): ForecastSlot => ({
    slotNo,
    state,
    driverId,
    spotterId: null,
    plannedStart: state === 'added' ? null : iso((slotNo - 1) * 120),
    start: iso(from),
    end: iso(to),
    diffMin: null,
  });
  const forecast = {
    raceStart: iso(0),
    raceEnd: { at: iso(380), source: 'session' as const },
    slots: [
      slot(1, 'done', 0, 120, 1),
      slot(2, 'running', 120, 246, 2),
      slot(3, 'ahead', 246, 366, null),
      slot(4, 'added', 366, 380, null),
    ],
  };
  const bars = (over: Partial<Parameters<typeof barsOf>[0]> = {}) =>
    barsOf({ d, positions, forecast, incidents: [], warnings: [], nowMs: at(150), ...over });
  const spans = (blocks: { slotNo: number; from: number; to: number }[]) =>
    blocks.map((b) => [b.slotNo, (b.from - T0) / 60_000, (b.to - T0) / 60_000]);

  it('puts the plan and the forecast on one axis, from the race start to the later end, with hour ticks', () => {
    const b = bars();
    expect([b.startMs, b.endMs]).toEqual([at(0), at(380)]);
    expect(b.hours).toEqual([60, 120, 180, 240, 300, 360].map(at));
    expect(spans(b.plan)).toEqual([
      [1, 0, 120],
      [2, 120, 240],
      [3, 240, 360],
    ]);
    expect(spans(b.forecast)).toEqual([
      [1, 0, 120],
      [2, 120, 246],
      [3, 246, 366],
      [4, 366, 380],
    ]);
    expect(b.forecast.map((x) => x.state)).toEqual(['done', 'running', 'ahead', 'added']);
  });

  it('marks the slots nobody drives, and leaves out the ones the race end dropped', () => {
    const dropped = {
      ...forecast,
      slots: [...forecast.slots.slice(0, 3), slot(4, 'dropped', 366, 366, 1)],
    };
    const b = bars({ forecast: dropped });
    expect(b.plan.map((x) => x.open)).toEqual([false, false, true]);
    expect(b.forecast.map((x) => x.slotNo)).toEqual([1, 2, 3]);
  });

  it('marks a slot whose holder marked its hours as can’t, and nothing for the other rules', () => {
    const warnings: PlanWarning[] = [
      { rule: 'availability', userId: 2, slots: [2, 3] },
      { rule: 'availability', userId: 1, slots: [3] },
      { rule: 'maxStintsInRow', userId: 1, slots: [1] },
    ];
    const b = bars({ warnings });
    // Ben drives 2 and spots 3; Tom holds nothing in 3.
    expect(b.plan.map((x) => x.conflict)).toEqual([false, true, true]);
    expect(b.forecast.map((x) => x.conflict)).toEqual([false, true, true, false]);
  });

  it('spans each incident, to now while it runs, clipped to the axis', () => {
    const b = bars({
      incidents: [
        { startedAt: iso(-10), endedAt: iso(5) },
        { startedAt: iso(30), endedAt: iso(40) },
        { startedAt: iso(140), endedAt: null },
      ],
    });
    expect(spans(b.incidents.map((i) => ({ slotNo: 0, ...i })))).toEqual([
      [0, 0, 5],
      [0, 30, 40],
      [0, 140, 150],
    ]);
  });

  it("draws a re-timed plan's own slots, and counts from the race start without a start time", () => {
    const retimed = {
      ...d,
      slotPlan: [
        { n: 1, startMin: 0, endMin: 150 },
        { n: 2, startMin: 150, endMin: 360 },
      ],
    };
    expect(spans(bars({ d: retimed }).plan)).toEqual([
      [1, 0, 150],
      [2, 150, 360],
    ]);
    const unset = bars({ d: detail(), forecast: { ...forecast, raceStart: iso(10) } });
    expect(spans(unset.plan)[0]).toEqual([1, 10, 130]);
  });
});
