import type { StopMarkKind } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { ApiError, apiSend } from './api';

const PATH = '/api/v1/strategy/stops';

type Sender = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export interface StopMarkRequest {
  /** The car the page shows, as `live:scope` names it. */
  sessionKey: string;
  carIdx: number;
  lap: number;
  /** `entered` is the last-stop lap typed in; null removes the mark. */
  mark: StopMarkKind | 'entered' | null;
  litres?: number;
}

/** What a refused or failed save means to the user. */
export function stopMarkError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400) return 'That value is not valid';
    if (error.status === 404) return "That isn't a car you can change";
    if (error.status === 503) return 'The database is unavailable; try again';
  }
  return "Couldn't reach the server";
}

export interface StopMarkState {
  saving: ReadonlySignal<boolean>;
  error: ReadonlySignal<string | null>;
  /** Saves and returns whether it worked; never throws. */
  save(request: StopMarkRequest): Promise<boolean>;
}

/** Stop marks (Docs/Specs/pit-plan-next-stop.md): the next dashboard push shows their effect. */
export function createStopMarks(send: Sender = apiSend): StopMarkState {
  const saving = signal(false);
  const error = signal<string | null>(null);
  return {
    saving,
    error,
    async save(request) {
      batch(() => {
        saving.value = true;
        error.value = null;
      });
      try {
        await send('PUT', PATH, request);
        saving.value = false;
        return true;
      } catch (err) {
        batch(() => {
          saving.value = false;
          error.value = stopMarkError(err);
        });
        return false;
      }
    },
  };
}

export function useStopMarks(send: Sender = apiSend): StopMarkState {
  return useMemo(() => createStopMarks(send), [send]);
}
