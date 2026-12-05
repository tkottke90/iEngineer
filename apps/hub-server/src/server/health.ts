import type { PersistenceStats } from '../persistence/queue.js';
import { getRuntime } from './runtime.js';
import { getTelemetryState } from '../state/telemetry-store.js';
import { getPool } from '../db/client.js';

export interface HealthReport {
  status: 'ok' | 'degraded' | 'starting';
  redis: 'up' | 'down' | 'unknown';
  postgres: 'up' | 'down' | 'unknown';
  migrations: 'pending' | 'ok' | 'failed' | 'unknown';
  migrationError: string | null;
  persistence: PersistenceStats | null;
  iracingConnected: boolean | null;
  sessionKey: string | null;
  lastLiveSampleAgeMs: number | null;
  lastSessionSampleAgeMs: number | null;
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

/**
 * Liveness + dependency status. The hub is "ok" when Redis is reachable;
 * a PostgreSQL problem is "degraded" (live analysis continues, persistence
 * is queued or dropped as reported).
 */
export async function healthReport(now = Date.now()): Promise<HealthReport> {
  const rt = getRuntime();
  const t = getTelemetryState();
  const age = (at: number | null) => (at === null ? null : now - at);

  let redis: HealthReport['redis'] = 'unknown';
  let postgres: HealthReport['postgres'] = 'unknown';
  if (rt) {
    redis = await withTimeout(rt.commandConn.ping(), 1_000).then(
      () => 'up' as const,
      () => 'down' as const,
    );
    postgres = await withTimeout(getPool().query('SELECT 1'), 2_000).then(
      () => 'up' as const,
      () => 'down' as const,
    );
  }
  const migrations = rt?.migrations.state ?? 'unknown';
  const status: HealthReport['status'] = !rt
    ? 'starting'
    : redis === 'up' && postgres === 'up' && migrations === 'ok'
      ? 'ok'
      : 'degraded';
  return {
    status,
    redis,
    postgres,
    migrations,
    migrationError: rt?.migrations.error ?? null,
    persistence: rt?.persistence.stats() ?? null,
    iracingConnected: t.iracingConnected,
    sessionKey: t.sessionKey,
    lastLiveSampleAgeMs: age(t.liveReceivedAt),
    lastSessionSampleAgeMs: age(t.sessionReceivedAt),
  };
}
