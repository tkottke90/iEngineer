// Ported from apps/hub-server/src/overlays/sample.ts (Docs/Specs/server-overlays-serving.md).
import {
  OVERLAY_SCHEMA_VERSION,
  type DriverView,
  type OverlayContext,
  type OverlayMetricEntry,
  type OverlayMetrics,
} from '@iracing-engineer/types';
import { CAR_ALIASES, DRIVER_ALIASES, TEAMMATES } from './metrics/aliases.js';
import type { ExposedMetric } from './metrics/types.js';

const NAMES = [
  ['Jane Driver', 'Driver, J', 'Wrong Side Up'],
  ['Alex Rivera', 'Rivera, A', 'Rivera Racing'],
  ['Sam Okafor', 'Okafor, S', 'Okafor Motorsport'],
  ['Mia Lindqvist', 'Lindqvist, M', 'Nordic Speed'],
  ['Kenji Sato', 'Sato, K', 'Team Sato'],
  ['Lucas Moreau', 'Moreau, L', 'Moreau GT'],
] as const;

/**
 * Deterministic, fully populated sample data for previews when no session is
 * running. Values drift with `tick` (one step per second) so previews animate.
 * Every catalogue field is non-null here; a test enforces that.
 */
export function sampleContext(
  tick: number,
  now = Date.now(),
  // The metrics exposed to overlays (OverlayMetrics.exposed()); the hub's default read a module-level snapshot.
  exposed: readonly ExposedMetric[] = [],
): OverlayContext {
  const wobble = (base: number, amp: number, phase = 0) =>
    Math.round((base + amp * Math.sin(tick / 3 + phase)) * 1000) / 1000;
  const lap = 14 + Math.floor(tick / 90);

  const standings: DriverView[] = NAMES.map(([name, abbrev, team], i) => {
    const gapToLeader = i === 0 ? 0 : wobble(i * 1.4, 0.3, i);
    return {
      carIdx: i + 1,
      name,
      abbrevName: abbrev,
      carNumber: i === 0 ? '7' : String(10 + i * 7),
      carName: i % 2 ? 'BMW M4 GT3' : 'Porsche 911 GT3 R',
      className: 'GT3',
      teamName: team,
      iRating: 4200 - i * 410,
      license: `${i < 3 ? 'A' : 'B'} ${(4.5 - i * 0.37).toFixed(2)}`,
      safetyRating: Math.round((4.5 - i * 0.37) * 100) / 100,
      position: i + 1,
      classPosition: i + 1,
      lapsCompleted: lap,
      lastLapTime: wobble(92.1 + i * 0.15, 0.25, i),
      bestLapTime: 91.6 + i * 0.12,
      gapToLeader,
      interval: 0,
      onPitRoad: i === 4 && tick % 20 < 5,
      pitStops: i === 4 ? 1 : 0,
      isPlayer: i === 1,
      isOnCamera: i === tick % NAMES.length,
    };
  });
  for (let i = 1; i < standings.length; i++) {
    standings[i].interval =
      Math.round(Math.max(0, standings[i].gapToLeader! - standings[i - 1].gapToLeader!) * 1000) /
      1000;
  }
  const player = standings[1];
  const camera = standings.find((d) => d.isOnCamera)!;

  return {
    meta: {
      schemaVersion: OVERLAY_SCHEMA_VERSION,
      dataVersion: tick,
      generatedAt: now,
      sessionActive: true,
      stale: false,
      ageMs: 16,
    },
    session: {
      trackName: 'Sebring International Raceway',
      trackConfig: 'International',
      sessionType: 'Race',
      lapsRemaining: Math.max(0, 30 - lap),
      timeRemaining: Math.max(0, 2700 - tick),
      fieldSize: standings.length,
    },
    player,
    camera: { driver: camera, groupName: 'TV1' },
    standings,
    battles: [{ ahead: standings[0], behind: standings[1], gap: standings[1].interval }],
    telemetry: {
      speedKph: wobble(185, 45),
      speedMph: wobble(115, 28),
      gear: 3 + (tick % 4),
      rpm: wobble(7200, 900),
      throttlePct: tick % 6 === 0 ? 0 : 100,
      brakePct: tick % 6 === 0 ? 85 : 0,
    },
    laps: { last: player.lastLapTime, best: player.bestLapTime, average: 92.2, trendPerLap: -0.04 },
    fuel: {
      level: Math.max(0, 42 - tick * 0.04),
      pct: Math.max(0, (42 - tick * 0.04) / 0.6),
      perLap: 2.21,
      lapsOfFuel: Math.max(0, (42 - tick * 0.04) / 2.21),
    },
    metrics: sampleMetrics(tick, exposed),
  };
}

/** A plausible size for a metric, so a sample value looks like the real thing. */
function baseFor(m: ExposedMetric): number {
  const d = m.definition;
  if (d.aggregation === 'count') return 12;
  if (d.aggregation === 'stddev') return 0.3;
  switch (d.field) {
    case 'lap_time':
      return 92.4;
    case 'fuel_used':
      return 2.3;
    case 'laps':
      return 26;
    case 'duration':
      return 3000;
    case 'duration_s':
      return 32;
    case 'fuel_added':
      return 55;
    case 'position':
    case 'class_position':
      return 3;
    case 'gap_to_leader':
      return 12;
    case 'speed':
      return 190;
    case 'throttle':
    case 'brake':
      return 0.5;
    default:
      return 40;
  }
}

const SAMPLE_TEAMMATES = [
  ['841653', 'Jane Driver'],
  ['902114', 'Alex Rivera'],
  ['775530', 'Sam Okafor'],
] as const;

/**
 * Deterministic sample of the metrics tree for every exposed metric, so a
 * template under construction renders before any session exists. Values drift
 * with `tick` and differ per alias, like real ones would.
 */
export function sampleMetrics(tick: number, exposed: readonly ExposedMetric[]): OverlayMetrics {
  const out: OverlayMetrics = {};
  for (const m of exposed) {
    const base = baseFor(m);
    const entry = (salt: number): OverlayMetricEntry => {
      const wob = (i: number, amp: number) =>
        Math.round((base + amp * Math.sin((tick + i * 7) / 5 + salt)) * 1000) / 1000;
      if (m.definition.shape === 'series') {
        const byStint = m.definition.groupBy === 'stint';
        const n = byStint ? 6 : 12;
        const first = byStint ? 1 : 3 + Math.floor(tick / 90);
        return {
          points: Array.from({ length: n }, (_, i) => ({
            x: first + i,
            y: wob(i, base * 0.01) - i * base * 0.0006,
            ...(byStint ? { driverId: SAMPLE_TEAMMATES[i % 3][0] } : {}),
          })),
          partial: true,
          status: 'ok',
        };
      }
      return { value: wob(0, base * 0.01), samples: 8, partial: false, status: 'ok' };
    };
    const node: OverlayMetrics[string] = {};
    [...CAR_ALIASES, ...DRIVER_ALIASES].forEach((a, i) => (node[a] = entry(i)));
    node[TEAMMATES] = SAMPLE_TEAMMATES.map(([id, name], i) => ({
      ...entry(10 + i),
      driver: { id, name },
    }));
    out[m.slug] = node;
  }
  return out;
}
