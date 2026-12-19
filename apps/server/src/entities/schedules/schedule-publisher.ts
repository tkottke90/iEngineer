/**
 * Sends `schedule:changed` to a schedule's room (Docs/Specs/schedule-undo-live.md §2), merged per schedule: the first
 * change goes at once, then at most one per `minIntervalMs`, and the last change is always sent. Writes come at human
 * pace, so this only matters for a burst, such as a stepper tapped or a restore.
 */
export function createSchedulePublisher(
  send: (id: number, lastGroupId: string | null) => void,
  minIntervalMs = 250,
): { notify: (id: number, lastGroupId: string | null) => void; stop: () => void } {
  const schedules = new Map<
    number,
    { sentAt: number; timer: ReturnType<typeof setTimeout> | null; pending: string | null }
  >();

  const flush = (id: number) => {
    const state = schedules.get(id);
    if (!state) return;
    state.timer = null;
    state.sentAt = Date.now();
    send(id, state.pending);
  };

  return {
    notify(id, lastGroupId) {
      const state = schedules.get(id) ?? { sentAt: -Infinity, timer: null, pending: null };
      schedules.set(id, state);
      state.pending = lastGroupId;
      if (state.timer) return;
      const wait = state.sentAt + minIntervalMs - Date.now();
      if (wait <= 0) flush(id);
      else {
        state.timer = setTimeout(() => flush(id), wait);
        // A push still waiting never holds the process open at shutdown.
        state.timer.unref?.();
      }
    },
    stop() {
      for (const state of schedules.values()) if (state.timer) clearTimeout(state.timer);
      schedules.clear();
    },
  };
}
