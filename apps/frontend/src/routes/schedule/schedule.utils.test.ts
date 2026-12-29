import type { PlanWarning } from '@iracing-engineer/types';
import { describe, expect, it } from 'vitest';
import { detail } from '@/testing/schedules';
import {
  candidateSummary,
  canEverUndo,
  isSystemGroup,
  changedFields,
  offPlanText,
  repairsText,
  repairThresholdText,
  settingsOf,
  slotsLost,
  stintsText,
  changeText,
  hourRanges,
  preferredRanges,
  overwriteText,
  groupText,
  targetText,
  clearsText,
  hourLabel,
  unmetText,
  lapsText,
  PROGRESS_LABELS,
  progressState,
  slotRangeText,
  warningText,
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

  it('writes a repair threshold in minutes as the editor sets it, else in seconds', () => {
    expect([180, 90, 1800, 50, 80, 3610].map(repairThresholdText)).toEqual([
      '3 min',
      '1.5 min',
      '30 min',
      '50 s',
      '1 min 20 s',
      '1 h 10 s',
    ]);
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
    expect(initials('Jordan Hayes')).toBe('JH');
    expect(initials('Mary Jane Watson')).toBe('MW');
    expect(initials('D. User')).toBe('DU');
    expect(initials('  tom   becker ')).toBe('TB');
    expect(initials('Émile Zola')).toBe('ÉZ');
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
    const nameOf = (id: number) => ({ 1: 'Tom', 2: 'Ben' })[id];
    expect(changeText({ kind: 'created', target: null, before: null, after: null }, nameOf)).toBe(
      'created the schedule',
    );
    expect(
      changeText({ kind: 'status', target: null, before: null, after: 'signup_open' }, nameOf),
    ).toBe('set the status to Signup open');
    expect(
      changeText({ kind: 'setting', target: 'stintMin', before: null, after: 55 }, nameOf),
    ).toBe('set the stint length to 55 min');
    expect(
      changeText({ kind: 'setting', target: 'lapTimeMs', before: null, after: 105_300 }, nameOf),
    ).toBe('set the planned lap time to 1:45.3');
    expect(
      changeText({ kind: 'setting', target: 'repairThresholdS', before: null, after: 180 }, nameOf),
    ).toBe('set the repair threshold to 3 min');
    expect(
      changeText({ kind: 'setting', target: 'repairThresholdS', before: null, after: 50 }, nameOf),
    ).toBe('set the repair threshold to 50 s');
    expect(
      changeText({ kind: 'setting', target: 'event', before: null, after: null }, nameOf),
    ).toBe('cleared the event');
    expect(
      changeText({ kind: 'setting', target: 'repairAlerts', before: null, after: false }, nameOf),
    ).toBe('set repair alerts to off');
    expect(
      changeText({ kind: 'member_joined', target: 'user:2', before: null, after: null }, nameOf),
    ).toBe('joined');
    expect(
      changeText({ kind: 'position', target: 'slot:7:driver', before: null, after: 2 }, nameOf),
    ).toBe('set the driver on slot 7 to Ben');
    expect(
      changeText({ kind: 'position', target: 'slot:7:driver', before: 1, after: 2 }, nameOf),
    ).toBe('changed the driver on slot 7 from Tom to Ben');
    expect(
      changeText({ kind: 'position', target: 'slot:7:driver', before: 9, after: null }, nameOf),
    ).toBe('cleared the driver on slot 7 (was a former member)');
    expect(
      changeText({ kind: 'position', target: 'slot:7:spotter', before: null, after: null }, nameOf),
    ).toBe('cleared the spotter on slot 7');
    expect(
      changeText({ kind: 'availability', target: 'user:2', before: null, after: {} }, nameOf),
    ).toBe('changed their availability');
    expect(
      changeText({ kind: 'alert_lead', target: 'user:2', before: null, after: 15 }, nameOf),
    ).toBe('set their alert lead time to 15 min');
  });
});

describe('signup text', () => {
  it('names slots, joining runs', () => {
    expect(slotRangeText([7])).toBe('slot 7');
    expect(slotRangeText([27, 25, 26])).toBe('slots 25–27');
    expect(slotRangeText([3, 5, 9, 10])).toBe('slots 3, 5 and 9–10');
    expect(slotRangeText([])).toBe('no slots');
  });

  it('writes each warning as a sentence with its limit', () => {
    const rules = { maxStintsInRow: 2, minRestMin: 90, minStints: 1 };
    const text = (rule: PlanWarning['rule'], slots: number[]) =>
      warningText({ rule, userId: 2, slots }, 'Ben', rules);
    expect(text('availability', [3, 4])).toBe(
      'Ben is on slots 3–4 but marked those hours as can’t.',
    );
    expect(text('spotterIsDriver', [5])).toBe('Ben drives and spots slot 5.');
    expect(text('maxStintsInRow', [1, 2, 3])).toBe(
      'Ben drives 3 stints in a row (slots 1–3); the limit is 2.',
    );
    expect(text('minRest', [6])).toBe('Ben rests less than 1 h 30 min before slot 6.');
    expect(text('minStints', [])).toBe('Ben drives fewer than 1 stint.');
  });

  it('labels progress and laps', () => {
    expect(PROGRESS_LABELS.not_started).toBe('Not started');
    expect(progressState('done')).toBe('on');
    expect(lapsText(36.9)).toBe('36');
    expect(lapsText(null)).toBe('—');
  });
});

describe('member settings text', () => {
  it('says what the plan misses of a member’s preferences', () => {
    expect(unmetText(undefined)).toEqual([]);
    expect(
      unmetText({ userId: 1, target: { driving: 1, target: 3 }, outsideHours: [12, 13] }),
    ).toEqual([
      'You drive 1 stint; your target is 3.',
      'Slots 12–13 are outside your preferred hours.',
    ]);
    expect(unmetText({ userId: 1, target: null, outsideHours: [4] })).toEqual([
      'Slot 4 is outside your preferred hours.',
    ]);
  });

  it('counts the names a change clears', () => {
    expect(clearsText([{ slotNo: 25 }, { slotNo: 26 }, { slotNo: 26 }])).toBe(
      'This clears 3 names on slots 25–26.',
    );
    expect(clearsText([{ slotNo: 3 }])).toBe('This clears 1 name on slot 3.');
  });

  it('labels an availability hour in a time zone', () => {
    expect(hourLabel('2027-01-23T19:00:00.000Z', 'America/Chicago')).toBe('Sat 13:00');
  });
});

describe('change group text', () => {
  const position = (slot: number, after: number | null) => ({
    scope: 'plan' as const,
    kind: 'position' as const,
    target: `slot:${slot}:driver`,
    before: 2,
    after,
  });
  const duration = {
    scope: 'setup' as const,
    kind: 'setting' as const,
    target: 'durationMin',
    before: 360,
    after: 240,
  };
  const edit = { action: 'edit' as const, restoreTo: null };

  it('names what an entry changed', () => {
    expect(targetText(position(7, 1))).toBe("slot 7's driver");
    expect(targetText(duration)).toBe('the duration');
    expect(targetText({ kind: 'alert_lead', target: 'user:2' })).toBe('their alert lead time');
  });

  it('says when the schedule went off plan and came back, as the system', () => {
    const state = (after: string) => ({
      kind: 'plan_state' as const,
      target: 'plan_state',
      before: after === 'off' ? 'on' : 'off',
      after,
      scope: 'plan' as const,
    });
    expect(changeText(state('off'))).toBe('the schedule went off plan');
    expect(changeText(state('on'))).toBe('the schedule came back on plan');
    expect(isSystemGroup({ entries: [state('off')] })).toBe(true);
    expect(isSystemGroup({ entries: [] })).toBe(false);
    expect(canEverUndo({ entries: [state('off')] })).toBe(false);
  });

  it('says what a pin did', () => {
    const pin = (after: boolean) => ({ kind: 'pin' as const, target: 'slot:7:pin', after });
    expect(changeText(pin(true))).toBe('pinned slot 7');
    expect(changeText(pin(false))).toBe('unpinned slot 7');
    expect(targetText(pin(true))).toBe("slot 7's pin");
    expect(canEverUndo({ entries: [{ ...pin(true), scope: 'plan', before: false }] })).toBe(true);
  });

  it('says what a fair-share opt-out did', () => {
    const optOut = (after: boolean) => ({
      kind: 'fair_share' as const,
      target: 'fair_share:3',
      after,
    });
    expect(changeText(optOut(true))).toBe('opted a driver out of the fair share');
    expect(changeText(optOut(false))).toBe('put a driver back in the fair share');
    expect(targetText(optOut(true))).toBe('the fair-share opt-out');
  });

  it('says what a correction did, and that it went back to telemetry', () => {
    const correction = (target: string, after: unknown) => ({
      kind: 'correction' as const,
      target,
      after,
    });
    expect(changeText(correction('stint:7:driver', 2))).toBe("corrected stint 7's driver");
    expect(changeText(correction('stint:7:slot', 5))).toBe("corrected stint 7's slot to 5");
    expect(changeText(correction('stop:2027-01-23T13:00:00.000Z:repair', false))).toMatch(
      /^corrected the stop at \d\d:\d\d's repair to not a repair$/,
    );
    expect(changeText(correction('period:7:spotter', null))).toBe(
      "put stint 7's spotter back to telemetry",
    );
    expect(targetText(correction('stop:2027-01-23T13:00:00.000Z:kind', 'repair'))).toMatch(
      /^the stop at \d\d:\d\d's kind$/,
    );
  });

  it('describes an edit, with the names a shrink cleared or the entries beyond the first', () => {
    const nameOf = (id: number) => ({ 1: 'Tom', 2: 'Ben' })[id];
    const text = (entries: Parameters<typeof groupText>[0]['entries']) =>
      groupText({ ...edit, entries }, undefined, nameOf);
    expect(text([{ ...position(7, 1), before: 2 }])).toBe(
      'changed the driver on slot 7 from Ben to Tom',
    );
    expect(groupText({ ...edit, entries: [duration, position(5, null), position(6, null)] })).toBe(
      'set the duration to 4 h, clearing 2 names',
    );
    expect(text([position(1, 1), position(2, 1)])).toMatch(/slot 1 .*Tom.* and 1 more$/);
  });

  it('describes an undo and a restore', () => {
    expect(groupText({ action: 'undo', restoreTo: null, entries: [position(7, 2)] })).toBe(
      "undid a change to slot 7's driver",
    );
    const restore = { action: 'restore' as const, restoreTo: '12', entries: [position(1, 1)] };
    expect(groupText(restore, (id) => (id === '12' ? '14:02' : undefined))).toBe(
      'put the signup back to 14:02 (1 position)',
    );
    expect(groupText(restore)).toBe('put the signup back to an earlier point (1 position)');
  });

  it('describes an applied plan by its candidate', () => {
    const entries = [position(1, 1), position(2, 2)];
    expect(groupText({ action: 'generate', restoreTo: null, candidate: 'even', entries })).toBe(
      'applied a generated plan: Most even laps (2 positions)',
    );
  });

  it('describes a way to adjust applied by its suggestion, counting the positions it changed', () => {
    const retimed = {
      scope: 'plan' as const,
      kind: 'slot_plan' as const,
      target: 'slot_plan',
      before: null,
      after: [],
    };
    expect(
      groupText({ action: 'replan', restoreTo: null, candidate: 'keep', entries: [retimed] }),
    ).toBe('applied a way to adjust: Keep the driver in the car');
    expect(
      groupText({
        action: 'replan',
        restoreTo: null,
        candidate: 'resolve',
        entries: [retimed, position(3, 2)],
      }),
    ).toBe('applied a way to adjust: Fix the knock-on (1 position)');
    expect(changeText(retimed)).toBe('re-timed the plan');
    expect(changeText({ ...retimed, after: null })).toBe('put the slot times back');
  });
});

describe('candidateSummary', () => {
  // 55 min stints at 100 s laps: 33 laps a stint.
  const settings = { stintMin: 55, lapTimeMs: 100_000 };
  const stats = {
    lapSpread: 0,
    warnings: 0,
    ratherNot: 0,
    targetsMet: { met: 0, of: 0 },
    aboveFairShare: true,
  };

  it('says how even the laps are, then the warnings, then the targets', () => {
    expect(candidateSummary(stats, settings)).toBe('Everyone drives the same laps. No warnings.');
    expect(
      candidateSummary(
        { ...stats, lapSpread: 33, ratherNot: 2, targetsMet: { met: 4, of: 6 } },
        settings,
      ),
    ).toBe(
      'Everyone drives within one stint of each other. Uses 2 rather-not hours. Meets 4 of 6 targets.',
    );
    expect(candidateSummary({ ...stats, lapSpread: 99, warnings: 1, ratherNot: 1 }, settings)).toBe(
      'Laps differ by up to 3 stints. 1 warning and uses 1 rather-not hour.',
    );
  });

  it('leaves out the laps without a lap time', () => {
    expect(candidateSummary({ ...stats, lapSpread: null }, { stintMin: 55, lapTimeMs: null })).toBe(
      'No warnings.',
    );
  });
});

describe('undo text', () => {
  const entry = (kind: 'position' | 'member_joined') => ({
    scope: 'plan' as const,
    kind,
    target: kind === 'position' ? 'slot:7:driver' : 'user:2',
    before: null,
    after: 2,
  });

  it('offers Undo only on groups that can ever be undone', () => {
    expect(canEverUndo({ entries: [entry('position')] })).toBe(true);
    expect(canEverUndo({ entries: [entry('member_joined')] })).toBe(false);
    expect(canEverUndo({ entries: [{ ...entry('position'), kind: 'correction' }] })).toBe(false);
    expect(canEverUndo({ entries: [] })).toBe(false);
  });

  it('says whose change replaced yours', () => {
    expect(overwriteText({ by: 'Ben', entries: [entry('position')] })).toBe(
      "Ben replaced your change: slot 7's driver",
    );
    expect(overwriteText({ by: null, entries: [entry('position'), entry('position')] })).toBe(
      "Someone replaced your change: slot 7's driver and 1 more",
    );
  });
});

describe('settings summary ranges', () => {
  const H = (day: number, hour: number) =>
    `2027-01-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

  it('merges consecutive hours and splits at gaps, in a given zone', () => {
    // Chicago is UTC-6 in January: 19:00 UTC is 13:00 there.
    expect(hourRanges([H(23, 20), H(23, 19), H(23, 23)], 'America/Chicago')).toBe(
      'Sat 13:00–15:00, Sat 17:00–18:00',
    );
  });

  it('names the next day when a range runs past midnight', () => {
    expect(hourRanges([H(24, 4), H(24, 5)], 'America/Chicago')).toBe('Sat 22:00–Sun 00:00');
    expect(hourRanges([], 'America/Chicago')).toBe('');
  });

  it('merges preferred hours, joining across midnight', () => {
    expect(preferredRanges([9, 7, 8])).toBe('07:00–10:00');
    expect(preferredRanges([22, 23, 0, 1, 12])).toBe('12:00–13:00, 22:00–02:00');
    expect(preferredRanges(Array.from({ length: 24 }, (_, h) => h))).toBe('All day');
    expect(preferredRanges([])).toBe('');
  });
});

describe('the setup draft (schedule-setup-drawer.md)', () => {
  const initial = settingsOf(detail());

  it('takes only the settings from a schedule', () => {
    expect(Object.keys(initial)).not.toContain('members');
    expect(initial).toMatchObject({ name: 'Daytona 24', stintMin: 120, repairAlerts: true });
  });

  it('patches only what the draft changed, nulls included', () => {
    expect(changedFields(initial, { ...initial })).toEqual({});
    expect(changedFields(initial, { ...initial, stintMin: 90 })).toEqual({ stintMin: 90 });
    expect(changedFields(initial, { ...initial, event: null, minStints: 2 })).toEqual({
      event: null,
      minStints: 2,
    });
    expect(changedFields({ ...initial, lapTimeMs: null }, initial)).toEqual({ lapTimeMs: 105_300 });
  });

  it('finds the positions on slots a shorter race loses', () => {
    const positions = [
      { slotNo: 1, role: 'driver' as const, userId: 1 },
      { slotNo: 3, role: 'spotter' as const, userId: 2 },
    ];
    // Six hours of two-hour stints is three slots; four hours is two.
    expect(slotsLost(initial, { durationMin: 240 }, positions)).toEqual([positions[1]]);
    expect(slotsLost(initial, { durationMin: 480 }, positions)).toEqual([]);
    expect(slotsLost(initial, { stintMin: 360 }, positions)).toEqual([positions[1]]);
  });

  it('words the summary rows', () => {
    expect(stintsText(90, 16)).toBe('90 min · 16 stints cover the race');
    expect(stintsText(90, 0)).toBe('90 min');
    expect(stintsText(null, 0)).toBe('Not set');
    expect(offPlanText(15, 90)).toBe('15 min from the plan (17% of a stint)');
    expect(offPlanText(15, null)).toBe('15 min from the plan');
    expect(repairsText(180, true)).toBe('Stops over 3 min · alerts on');
    expect(repairsText(90, false)).toBe('Stops over 1.5 min · alerts off');
    expect(repairsText(50, true)).toBe('Stops over 50 s · alerts on');
  });
});
