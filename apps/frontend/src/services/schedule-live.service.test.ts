import { describe, expect, it, vi } from 'vitest';
import { createScheduleSignals } from './schedule-live.service';

describe('schedule signals', () => {
  it('subscribes with the schedule id and passes on its newest group', () => {
    const subscribe = vi.fn().mockReturnValue(() => {});
    const listener = vi.fn();
    createScheduleSignals({ subscribe }).subscribe(4, listener);
    expect(subscribe.mock.calls[0][0]).toBe('schedule');
    expect(subscribe.mock.calls[0][3]).toEqual({ id: 4 });

    const push = subscribe.mock.calls[0][1] as (details: unknown) => void;
    push({ id: 4, lastGroupId: '12' });
    push({ id: 4, lastGroupId: null });
    push({ id: 5, lastGroupId: '13' });
    push('nonsense');
    expect(listener.mock.calls).toEqual([['12'], [null]]);
  });

  it('tells the race listener about new actuals and a new plan state, never the plan listener', () => {
    const subscribe = vi.fn().mockReturnValue(() => {});
    const listener = vi.fn();
    const onRace = vi.fn();
    createScheduleSignals({ subscribe }).subscribe(4, listener, onRace);
    const push = subscribe.mock.calls[0][1] as (details: unknown) => void;
    push({ id: 4, kind: 'actuals' });
    push({ id: 4, kind: 'plan' });
    push({ id: 5, kind: 'plan' });
    expect(onRace).toHaveBeenCalledTimes(2);
    expect(listener).not.toHaveBeenCalled();
  });
});
