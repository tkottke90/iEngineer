import type { Application } from 'express';
import type { RaceState as RaceStateSnapshot } from '@iracing-engineer/types';
import type { SessionContext } from './entities/session-context.js';
import { RaceState } from './entities/race-state.js';
import { TelemetryStore } from './entities/telemetry-store.js';
import type { View } from './utils/live-view.utils.js';

/** What a view of no live session reads: an empty store and race state (a context can close under a view). */
export const NO_TELEMETRY: Readonly<TelemetryStore> = new TelemetryStore();
export const NO_RACE: RaceStateSnapshot = new RaceState().getSnapshot();

/** The live context a view shows, or null when its session has closed. */
export function contextOf(app: Application, view: View): SessionContext | null {
  return app.sessions.get(view.sessionKey);
}
