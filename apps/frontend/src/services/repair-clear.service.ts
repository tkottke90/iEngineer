import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { ApiError, apiSend } from './api';

const PATH = '/api/v1/strategy/repair/clear';

type Sender = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/** The car the page shows, as `live:scope` names it: the server's own view of the caller may be another live race. */
export interface ClearTarget {
  sessionKey: string;
  carIdx: number;
}

export interface RepairCleared {
  cleared: { leftS: number; optLeftS: number };
}

/** Clears the repair time held for the caller's car (Docs/Specs/hold-repair-time.md §3). */
export function clearRepairTime(
  target: ClearTarget,
  send: Sender = apiSend,
): Promise<RepairCleared> {
  return send<RepairCleared>('POST', PATH, target);
}

/** What a refused or failed clear means to the user. */
export function clearError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'repair_reported') return 'The game is reporting the repair time again';
    if (error.code === 'nothing_held') return 'No repair time is held any more';
    if (error.status === 404) return "That isn't a car you can clear";
  }
  return "Couldn't reach the server";
}

export interface RepairClearState {
  clearing: ReadonlySignal<boolean>;
  error: ReadonlySignal<string | null>;
  /** Clears and returns whether it worked; never throws. */
  clear(target: ClearTarget): Promise<boolean>;
}

export function createRepairClear(send: Sender = apiSend): RepairClearState {
  const clearing = signal(false);
  const error = signal<string | null>(null);
  return {
    clearing,
    error,
    async clear(target) {
      batch(() => {
        clearing.value = true;
        error.value = null;
      });
      try {
        await clearRepairTime(target, send);
        clearing.value = false;
        return true;
      } catch (err) {
        batch(() => {
          clearing.value = false;
          error.value = clearError(err);
        });
        return false;
      }
    },
  };
}

/** One clear state per component, for its lifetime. */
export function useRepairClear(send: Sender = apiSend): RepairClearState {
  return useMemo(() => createRepairClear(send), [send]);
}
