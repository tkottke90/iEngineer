import { describe, expect, it } from 'vitest';
import {
  changeText,
  countText,
  fromLocalInput,
  lapTimeText,
  parseLapTime,
  slotTimeText,
  thresholdPercent,
  toLocalInput,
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

  it('writes and reads lap times as m:ss.s', () => {
    expect(lapTimeText(105_300)).toBe('1:45.3');
    expect(lapTimeText(65_000)).toBe('1:05.0');
    expect(lapTimeText(null)).toBe('');
    expect(parseLapTime('1:45.3')).toBe(105_300);
    expect(parseLapTime('105.3')).toBe(105_300);
    expect(parseLapTime(' 1:45 ')).toBe(105_000);
    expect(parseLapTime('')).toBe(null);
    expect(parseLapTime('1:75')).toBe(undefined);
    expect(parseLapTime('fast')).toBe(undefined);
  });

  it('gives the off-plan threshold as a share of the stint', () => {
    expect(thresholdPercent(10, 55)).toBe(18);
    expect(thresholdPercent(10, null)).toBe(null);
  });

  it('turns a start between UTC and the local datetime field', () => {
    const local = toLocalInput('2027-01-23T19:00:00.000Z');
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(fromLocalInput(local)).toBe('2027-01-23T19:00:00.000Z');
    expect(toLocalInput(null)).toBe('');
    expect(fromLocalInput('')).toBe(null);
  });

  it('labels slot times by the clock, else by the race clock', () => {
    expect(slotTimeText('2027-01-23T19:00:00Z', 55, 'America/Chicago')).toBe('Sat 13:55');
    expect(slotTimeText(null, 55)).toBe('+0:55');
    expect(slotTimeText(null, 1430)).toBe('+23:50');
  });

  it('describes each kind of change for the history', () => {
    expect(changeText({ kind: 'created', target: null, after: null })).toBe('created the schedule');
    expect(changeText({ kind: 'status', target: null, after: 'signup_open' })).toBe(
      'set the status to Signup open',
    );
    expect(changeText({ kind: 'setting', target: 'stintMin', after: 55 })).toBe(
      'set the stint length to 55 min',
    );
    expect(changeText({ kind: 'setting', target: 'lapTimeMs', after: 105_300 })).toBe(
      'set the planned lap time to 1:45.3',
    );
    expect(changeText({ kind: 'setting', target: 'repairThresholdS', after: 180 })).toBe(
      'set the repair threshold to 3 min',
    );
    expect(changeText({ kind: 'setting', target: 'event', after: null })).toBe('cleared the event');
    expect(changeText({ kind: 'setting', target: 'repairAlerts', after: false })).toBe(
      'set repair alerts to off',
    );
    expect(changeText({ kind: 'member_joined', target: 'user:2', after: null })).toBe('joined');
    expect(changeText({ kind: 'position', target: 'slot:7:driver', after: 2 })).toBe(
      'set the driver on slot 7',
    );
    expect(changeText({ kind: 'position', target: 'slot:7:spotter', after: null })).toBe(
      'cleared the spotter on slot 7',
    );
    expect(changeText({ kind: 'availability', target: 'user:2', after: {} })).toBe(
      'changed their availability',
    );
    expect(changeText({ kind: 'alert_lead', target: 'user:2', after: 15 })).toBe(
      'set their alert lead time to 15 min',
    );
  });
});
