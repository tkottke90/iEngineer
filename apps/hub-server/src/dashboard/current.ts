import type { DashboardDTO } from '@iracing-engineer/types';
import { buildDashboard } from './build-dto.js';
import { getRuntime } from '../server/runtime.js';
import { getTelemetryState } from '../state/telemetry-store.js';
import { getSnapshot } from '../state/race-state.js';

/** The dashboard snapshot from the running pipeline (in-memory, no I/O). */
export function currentDashboard(now = Date.now()): DashboardDTO {
  const rt = getRuntime();
  return buildDashboard({
    now,
    telemetry: getTelemetryState(),
    race: getSnapshot(),
    strategy: rt ? rt.pipeline.strategy.snapshot(now) : null,
    presences: rt?.camera.getPresences() ?? [],
    lastCommand: rt?.camera.getLastCommand() ?? null,
    redisReady: rt?.commandConn.status === 'ready',
    persistence: rt?.persistence.stats() ?? null,
  });
}
