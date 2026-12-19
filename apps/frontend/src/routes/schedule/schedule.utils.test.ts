import { describe, expect, it } from 'vitest';
import {
  countText,
  durationText,
  filterCounts,
  filtered,
  initials,
  mainAction,
  parseStatusFilter,
  standingText,
  startText,
  subtitle,
} from './schedule.utils';

describe('schedule utils', () => {
  it('reads the status filter from the URL, anything unknown as all', () => {
    expect(parseStatusFilter('signup_open')).toBe('signup_open');
    expect(parseStatusFilter('nonsense')).toBe('all');
    expect(parseStatusFilter(undefined)).toBe('all');
  });

  it('counts and filters by status', () => {
    const items = [{ status: 'draft' }, { status: 'draft' }, { status: 'completed' }] as const;
    expect(filterCounts(items)).toEqual({
      all: 3,
      live: 0,
      signup_open: 0,
      final: 0,
      draft: 2,
      completed: 1,
    });
    expect(filtered(items, 'completed')).toEqual([{ status: 'completed' }]);
    expect(filtered(items, 'all')).toHaveLength(3);
    expect(countText(items)).toBe('2 in use or planned · 1 completed');
  });

  it('says what a schedule still needs, else its open positions', () => {
    expect(
      standingText({ missing: ['stintMin', 'lapTimeMs'], openPositions: 0, slotCount: 0 }),
    ).toBe('Stint length not set');
    expect(standingText({ missing: [], openPositions: 52, slotCount: 26 })).toBe(
      '52 of 52 positions open',
    );
  });

  it('writes durations in hours and minutes', () => {
    expect(durationText(1440)).toBe('24 h');
    expect(durationText(390)).toBe('6 h 30 min');
    expect(durationText(45)).toBe('45 min');
    expect(durationText(null)).toBe('—');
  });

  it('describes the event and the stints', () => {
    expect(subtitle({ event: 'Daytona road course', slotCount: 27, stintMin: 55 })).toBe(
      'Daytona road course · 27 stints of 55 min',
    );
    expect(subtitle({ event: null, slotCount: 0, stintMin: null })).toBe(
      'No event chosen · stint length not set',
    );
  });

  it("shows the start in the viewer's time zone", () => {
    expect(startText('2027-01-23T19:00:00Z', 'America/Chicago')).toBe('Sat, 23 Jan 2027, 13:00');
    expect(startText(null)).toBe('Not set');
  });

  it('makes chip initials and picks the main action', () => {
    expect(initials('ben')).toBe('BE');
    expect(initials('  ')).toBe('?');
    expect(mainAction('live')).toBe('Open live');
    expect(mainAction('completed')).toBe('View');
    expect(mainAction('final')).toBe('Manage');
  });
});
