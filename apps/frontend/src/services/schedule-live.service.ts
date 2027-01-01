import { socket as defaultSocket, type SocketClient } from './socket';

// A schedule's live room (Docs/Specs/schedule-undo-live.md §2): the server says the schedule changed, and the page
// fetches it again. The subscribe reply says the same, so a rejoin after a reconnect fetches only if something was
// missed.

export interface ScheduleSignals {
  /**
   * Listens for changes to one schedule: `lastGroupId` is its newest change group, or null once it is deleted.
   * Returns the stop.
   */
  subscribe(
    id: number,
    listener: (lastGroupId: string | null) => void,
    /**
     * Told when the race moved: its actuals may have changed (Docs/Specs/schedule-actuals.md §2), or the off-plan
     * watcher stored a new plan state (Docs/Specs/schedule-off-plan.md).
     */
    onActuals?: () => void,
    /** Told when an alert was sent or acknowledged. */
    onAlerts?: () => void,
  ): () => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function createScheduleSignals(
  socket: Pick<SocketClient, 'subscribe'> = defaultSocket,
): ScheduleSignals {
  return {
    subscribe(id, listener, onActuals, onAlerts) {
      return socket.subscribe(
        'schedule',
        (details) => {
          if (!isRecord(details) || details.id !== id) return;
          if (details.kind === 'actuals' || details.kind === 'plan') return onActuals?.();
          if (details.kind === 'alerts') return onAlerts?.();
          const { lastGroupId } = details;
          if (typeof lastGroupId === 'string' || lastGroupId === null) listener(lastGroupId);
        },
        undefined,
        { id },
      );
    },
  };
}

export const scheduleSignals = createScheduleSignals();
