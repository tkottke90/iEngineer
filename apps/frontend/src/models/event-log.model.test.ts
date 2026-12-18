import type { RaceEvent } from '@iracing-engineer/types';
import { effect } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import { EventLog } from './event-log.model';

function event(over: Partial<RaceEvent> = {}): RaceEvent {
  return {
    type: 'competitor:pit_entry',
    sessionId: 's1',
    sessionTime: 100,
    lapNumber: 3,
    lapDistPct: 0.9,
    payload: { carIdx: 4 },
    ...over,
  };
}

describe('EventLog', () => {
  it('starts empty with no session', () => {
    expect(new EventLog().snapshot.value).toEqual({ sessionId: null, events: [] });
  });

  it('loads the reply as given, newest first', () => {
    const log = new EventLog();
    const events = [event({ sessionTime: 200 }), event({ sessionTime: 100 })];
    log.load('s1', events);
    expect(log.snapshot.value).toEqual({ sessionId: 's1', events });
  });

  it('puts a new event first', () => {
    const log = new EventLog();
    log.load('s1', [event({ sessionTime: 100 })]);
    log.add(event({ sessionTime: 150 }));
    expect(log.snapshot.value.events.map((e) => e.sessionTime)).toEqual([150, 100]);
  });

  it('starts over when an event comes from another session', () => {
    const log = new EventLog();
    log.load('s1', [event()]);
    log.add(event({ sessionId: 's2', sessionTime: 5 }));
    expect(log.snapshot.value).toEqual({
      sessionId: 's2',
      events: [event({ sessionId: 's2', sessionTime: 5 })],
    });
  });

  it('drops a push identical to the newest event', () => {
    const log = new EventLog();
    log.load('s1', [event()]);
    log.add(event());
    expect(log.snapshot.value.events).toHaveLength(1);
  });

  it('keeps an event that differs only in its payload', () => {
    const log = new EventLog();
    log.load('s1', [event()]);
    log.add(event({ payload: { carIdx: 5 } }));
    expect(log.snapshot.value.events).toHaveLength(2);
  });

  it('keeps at most 300 events', () => {
    const log = new EventLog();
    log.load(
      's1',
      Array.from({ length: 400 }, (_, i) => event({ sessionTime: 400 - i })),
    );
    expect(log.snapshot.value.events).toHaveLength(300);
    log.add(event({ sessionTime: 1000 }));
    expect(log.snapshot.value.events).toHaveLength(300);
    expect(log.snapshot.value.events[0].sessionTime).toBe(1000);
  });

  it('replaces the snapshot and notifies readers on each change', () => {
    const log = new EventLog();
    const reader = vi.fn();
    effect(() => reader(log.snapshot.value));
    reader.mockClear();
    const before = log.snapshot.value;
    log.add(event());
    expect(log.snapshot.value).not.toBe(before);
    expect(reader).toHaveBeenCalledOnce();
  });
});
