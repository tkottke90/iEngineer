import { describe, expect, it } from 'vitest';
import { detail } from '@/testing/schedules';
import {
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
