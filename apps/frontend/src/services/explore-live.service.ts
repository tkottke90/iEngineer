import type { ExploreVersions } from '@iracing-engineer/types';
import { socket as defaultSocket, type SocketClient } from './socket';

// The Data Explorer's live signal (Docs/Specs/contracts/explore-api.md, live results): the server says a live session's
// rows moved on, and the page fetches its result again if a kind it reads did.

export type ExploreSignal =
  /** Some of a live session's rows were written: each kind's version now. */
  | { kind: 'changed'; sessionKey: string; versions: ExploreVersions }
  /** Joined (or re-joined after a reconnect) a live session's room: signals may have been missed. */
  | { kind: 'joined'; sessionKey: string };

export interface ExploreSignals {
  subscribe(listener: (signal: ExploreSignal) => void): () => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Reads `explore` pushes: a reply or reset names the live session, a change carries its versions. */
export function createExploreSignals(
  socket: Pick<SocketClient, 'subscribe'> = defaultSocket,
): ExploreSignals {
  return {
    subscribe(listener) {
      return socket.subscribe('explore', (details) => {
        if (!isRecord(details)) return;
        if (typeof details.sessionKey === 'string' && isRecord(details.versions)) {
          listener({
            kind: 'changed',
            sessionKey: details.sessionKey,
            versions: details.versions as ExploreVersions,
          });
        } else if (typeof details.liveSessionKey === 'string') {
          listener({ kind: 'joined', sessionKey: details.liveSessionKey });
        }
      });
    },
  };
}

export const exploreSignals = createExploreSignals();
