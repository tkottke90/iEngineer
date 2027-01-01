import {
  NO_ACTUALS,
  type ScheduleForecast,
  type Suggestion,
  type SuggestionKind,
} from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import { detail, forecast, NO_LINK } from '@/testing/schedules';
import { ScheduleSetup, type ScheduleSetupApi } from './schedule-setup.model';
import { WaysToAdjust } from './ways-to-adjust.model';

const LINKED = { ...NO_LINK, state: 'linked' as const, sessionBase: '9001', carIdx: 7 };
// Live, three slots: Tom, then Ben spotted by Tom, then Tom.
const LIVE = detail({
  status: 'live',
  startsAt: '2027-01-23T12:00:00.000Z',
  link: LINKED,
  lastGroupId: '40',
  lockedThrough: 1,
  positions: [
    { slotNo: 1, role: 'driver', userId: 1 },
    { slotNo: 2, role: 'driver', userId: 2 },
    { slotNo: 2, role: 'spotter', userId: 1 },
    { slotNo: 3, role: 'driver', userId: 1 },
  ],
});
const OFF: ScheduleForecast = forecast({
  basis: 'race',
  plan: { ...forecast().plan, state: 'off', driftMin: 30 },
});

const suggestion = (kind: SuggestionKind, over: Partial<Suggestion> = {}): Suggestion => ({
  kind,
  title: `Way ${kind}`,
  isDefault: kind === 'keep',
  slots: [
    { n: 1, startMin: 0, endMin: 120 },
    { n: 2, startMin: 120, endMin: 270 },
    { n: 3, startMin: 270, endMin: 360 },
  ],
  positions: LIVE.positions,
  changed: [],
  effects: {
    starts: [],
    added: [],
    shortened: [],
    dropped: [],
    noDriver: [],
    warnings: [],
    laps: { team: 200, drivers: [] },
    fairShare: 100,
  },
  ...over,
});

function build(over: Partial<ScheduleSetupApi> = {}, ways = [suggestion('keep')]) {
  const api: ScheduleSetupApi = {
    getSchedule: vi.fn().mockResolvedValue(LIVE),
    updateSchedule: vi.fn(),
    setScheduleStatus: vi.fn(),
    removeScheduleMember: vi.fn(),
    copySchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    listScheduleChanges: vi.fn().mockResolvedValue({ groups: [], next: null }),
    setSchedulePosition: vi.fn(),
    updateMyScheduleSettings: vi.fn(),
    undoScheduleChange: vi.fn(),
    restoreSchedulePositions: vi.fn(),
    applySchedulePlan: vi.fn(),
    replanSchedule: vi.fn().mockResolvedValue({ ...LIVE, lastGroupId: '41' }),
    listLinkSessions: vi.fn(),
    linkSchedule: vi.fn(),
    unlinkSchedule: vi.fn(),
    goLiveSchedule: vi.fn(),
    endScheduleRace: vi.fn(),
    getScheduleActuals: vi.fn().mockResolvedValue({ ...NO_ACTUALS, session: '9001:2' }),
    getScheduleForecast: vi.fn().mockResolvedValue(OFF),
    setScheduleCorrection: vi.fn(),
    removeScheduleCorrection: vi.fn(),
    setSchedulePin: vi.fn(),
    getScheduleAlerts: vi.fn(),
    setScheduleChannel: vi.fn(),
    ...over,
  };
  const setup = new ScheduleSetup(4, api, { subscribe: () => () => {} });
  const suggest = vi.fn().mockReturnValue(ways);
  const adjust = new WaysToAdjust(setup, suggest, () => Date.parse('2027-01-23T14:30:00Z'));
  return { api, setup, suggest, adjust };
}

const refused = new ApiError(
  409,
  'Conflict',
  'conflict',
  'The plan changed since this was worked out.',
);

describe('WaysToAdjust', () => {
  it('offers nothing on plan, without working anything out', async () => {
    const { setup, suggest, adjust } = build({
      getScheduleForecast: vi.fn().mockResolvedValue(forecast({ basis: 'race' })),
    });
    await setup.load();
    expect(adjust.suggestions.value).toEqual([]);
    expect(suggest).not.toHaveBeenCalled();
  });

  it('works the suggestions out from the schedule, its actuals and its forecast, again only when they change', async () => {
    const { api, setup, suggest, adjust } = build();
    await setup.load();
    expect(adjust.suggestions.value.map((s) => s.kind)).toEqual(['keep']);
    expect(adjust.suggestions.value).toHaveLength(1);
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest.mock.calls[0][0]).toMatchObject({
      detail: LIVE,
      forecast: OFF,
      now: '2027-01-23T14:30:00.000Z',
    });
    api.getScheduleForecast = vi.fn().mockResolvedValue({ ...OFF, projectedLaps: 190 });
    await setup.loadForecast();
    void adjust.suggestions.value;
    expect(suggest).toHaveBeenCalledTimes(2);
  });

  it('is a radio group: one way is always selected, the default at first, and only a way other than it is previewed', async () => {
    const { setup, adjust } = build({}, [suggestion('keep'), suggestion('change_now')]);
    expect(adjust.selected.value).toBe(null);
    await setup.load();
    // The default is the forecast the page already shows: selected, with nothing laid over the page.
    expect(adjust.selected.value).toBe('keep');
    expect(adjust.previewing.value).toBe(null);
    adjust.preview('change_now');
    expect(adjust.selected.value).toBe('change_now');
    expect(adjust.previewing.value?.kind).toBe('change_now');
    // Choosing the selected way again keeps it; choosing the default goes back to the forecast.
    adjust.preview('change_now');
    expect(adjust.selected.value).toBe('change_now');
    adjust.preview('keep');
    expect(adjust.selected.value).toBe('keep');
    expect(adjust.previewing.value).toBe(null);
  });

  it('falls back to the default once the selected way is no longer offered', async () => {
    const { api, setup, suggest, adjust } = build({}, [
      suggestion('keep'),
      suggestion('change_now'),
    ]);
    await setup.load();
    adjust.preview('change_now');
    suggest.mockReturnValue([suggestion('keep')]);
    api.getScheduleForecast = vi.fn().mockResolvedValue({ ...OFF });
    await setup.loadForecast();
    expect(adjust.selected.value).toBe('keep');
    expect(adjust.previewing.value).toBe(null);
  });

  it('sends the whole slot list and only the positions it changes on those slots', async () => {
    // Slot 3 is dropped (the server clears its name); Tom takes slot 2 and its spotter position is left open.
    const resolve = suggestion('resolve', {
      slots: [
        { n: 1, startMin: 0, endMin: 120 },
        { n: 2, startMin: 120, endMin: 360 },
      ],
      positions: [
        { slotNo: 1, role: 'driver', userId: 1 },
        { slotNo: 2, role: 'driver', userId: 1 },
      ],
    });
    const { api, setup, adjust } = build({}, [suggestion('keep'), resolve]);
    await setup.load();
    adjust.preview('resolve');
    await adjust.apply('resolve');
    expect(api.replanSchedule).toHaveBeenCalledWith(4, {
      suggestion: 'resolve',
      basedOn: '40',
      slots: resolve.slots,
      positions: [
        { slotNo: 2, role: 'driver', userId: 1 },
        { slotNo: 2, role: 'spotter', userId: null },
      ],
    });
    expect(adjust.applied.value).toEqual({ groupId: '41', title: 'Way resolve', error: null });
    // Applied, the default is selected again.
    expect(adjust.selected.value).toBe('keep');
    expect(adjust.previewing.value).toBe(null);
  });

  it('shows why an apply was refused and fetches the plan again', async () => {
    const { api, setup, adjust } = build({ replanSchedule: vi.fn().mockRejectedValue(refused) });
    await setup.load();
    const fetched = vi.mocked(api.getSchedule).mock.calls.length;
    await adjust.apply('keep');
    expect(adjust.error.value).toEqual({
      kind: 'keep',
      message: 'The plan changed since this was worked out.',
    });
    expect(adjust.applied.value).toBe(null);
    expect(api.getSchedule).toHaveBeenCalledTimes(fetched + 1);
  });

  it('sends one apply at a time', async () => {
    let answer!: (value: unknown) => void;
    const { api, setup, adjust } = build({
      replanSchedule: vi.fn().mockReturnValue(new Promise((resolve) => (answer = resolve))),
    });
    await setup.load();
    const first = adjust.apply('keep');
    expect(adjust.applying.value).toBe(true);
    await adjust.apply('keep');
    answer({ ...LIVE, lastGroupId: '41' });
    await first;
    expect(api.replanSchedule).toHaveBeenCalledTimes(1);
    expect(adjust.applying.value).toBe(false);
  });

  it('undoes the way just applied, or keeps the notice with the reason', async () => {
    const { api, setup, adjust } = build({
      undoScheduleChange: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiError(409, 'Conflict', 'conflict', 'Slots have been driven since'),
        )
        .mockResolvedValueOnce(LIVE),
    });
    await setup.load();
    await adjust.apply('keep');
    await adjust.undoApplied();
    expect(api.undoScheduleChange).toHaveBeenCalledWith(4, '41');
    expect(adjust.applied.value?.error).toBe('Slots have been driven since');
    await adjust.undoApplied();
    expect(adjust.applied.value).toBe(null);
  });

  it('lets any member apply while Live, and nobody once completed', async () => {
    const { setup, adjust } = build({
      getSchedule: vi.fn().mockResolvedValue({ ...LIVE, status: 'completed' }),
    });
    await setup.load();
    expect(adjust.canApply.value).toBe(false);
    const live = build();
    await live.setup.load();
    expect(live.adjust.canApply.value).toBe(true);
  });
});
