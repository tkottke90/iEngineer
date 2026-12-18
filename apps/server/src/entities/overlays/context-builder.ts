// Ported from apps/hub-server/src/overlays/context-builder.ts (Docs/Specs/server-overlays-serving.md).
import {
  OVERLAY_SCHEMA_VERSION,
  type BattleView,
  type CarState,
  type DriverView,
  type OverlayContext,
  type RaceState,
  type SessionDriver,
  type StrategySnapshot,
} from '@iracing-engineer/types';
import { LIVE_STALE_MS, type TelemetryStore } from '../telemetry-store.js';
import type { MetricsInput } from './metrics/types.js';
import { buildMetricsTree } from './metrics/tree.js';

/** The parts of the telemetry store the context reads. */
export type OverlayTelemetry = Pick<
  TelemetryStore,
  'live' | 'liveReceivedAt' | 'session' | 'sessionInfo' | 'sessionKey'
>;

export interface OverlayInputs {
  now: number;
  dataVersion: number;
  telemetry: Readonly<OverlayTelemetry>;
  race: RaceState;
  strategy: StrategySnapshot | null;
  /** The overlay metric cache, or absent when metrics are not wired (tests, no session). */
  metrics?: MetricsInput | null;
  /**
   * The viewer's car (Docs/Specs/concurrent-sessions.md §3), shown as `player`; left out, the session's player car.
   * Only the player car has car data: for another car, telemetry, laps and fuel are null.
   */
  heroIdx?: number | null;
}

/** SDK sentinels (0 / negative / empty) → null. */
const positive = (v: number | null | undefined): number | null =>
  v !== null && v !== undefined && Number.isFinite(v) && v > 0 ? v : null;
const nonNegative = (v: number | null | undefined): number | null =>
  v !== null && v !== undefined && Number.isFinite(v) && v >= 0 ? v : null;
const text = (v: string | null | undefined): string | null => (v && v.trim() ? v.trim() : null);

/**
 * Pure: in-memory hub state → the overlay data contract (OverlayContext v1).
 * Only display-ready values (strings, numbers, booleans); enumerations are out
 * of scope (Docs/Specs/overlays.md §3).
 */
export function buildOverlayContext(i: OverlayInputs): OverlayContext {
  const t = i.telemetry;
  const info = t.sessionInfo;
  const live = t.live;
  const sess = t.session;
  const sessionPlayer = info?.player_car_idx ?? i.race.session?.playerCarIdx ?? null;
  const playerIdx = i.heroIdx === undefined ? sessionPlayer : i.heroIdx;
  const carData = playerIdx !== null && playerIdx === sessionPlayer;
  const cameraIdx = live?.camCarIdx ?? null;
  const ageMs = t.liveReceivedAt === null ? null : Math.max(0, i.now - t.liveReceivedAt);

  const racing = (info?.drivers ?? []).filter((d) => !d.is_pace_car && !d.is_spectator);
  const field = i.race.field;
  const views = new Map<number, DriverView>();
  for (const d of racing) {
    views.set(d.car_idx, driverView(d, field[d.car_idx], playerIdx, cameraIdx));
  }
  // Interval: gap to the car one overall position ahead.
  const byPosition = new Map<number, DriverView>();
  for (const v of views.values()) if (v.position !== null) byPosition.set(v.position, v);
  for (const v of views.values()) {
    if (v.position === null || v.position === 1 || v.gapToLeader === null) continue;
    const ahead = byPosition.get(v.position - 1);
    if (ahead?.gapToLeader != null) v.interval = Math.max(0, v.gapToLeader - ahead.gapToLeader);
  }

  const standings = [...views.values()].sort(
    (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.carIdx - b.carIdx,
  );

  const battles: BattleView[] = [];
  for (const b of i.race.signals.activeBattles ?? []) {
    const ahead = views.get(b.leadCarIdx);
    const behind = views.get(b.trailCarIdx);
    if (!ahead || !behind) continue;
    const gap =
      ahead.gapToLeader !== null && behind.gapToLeader !== null
        ? Math.abs(behind.gapToLeader - ahead.gapToLeader)
        : null;
    battles.push({ ahead, behind, gap });
  }

  const cameraGroup = live?.camGroupNumber ?? null;
  const strategy = i.strategy;
  const hasSession = Boolean(t.sessionKey && info);

  return {
    meta: {
      schemaVersion: OVERLAY_SCHEMA_VERSION,
      dataVersion: i.dataVersion,
      generatedAt: i.now,
      sessionActive: hasSession,
      stale: ageMs === null || ageMs > LIVE_STALE_MS,
      ageMs,
    },
    session: {
      trackName: text(info?.track_display_name) ?? text(info?.track_name),
      trackConfig: text(info?.track_config_name),
      sessionType: text(info?.session_type),
      lapsRemaining: nonNegative(sess?.sessionLapsRemain),
      timeRemaining: nonNegative(sess?.sessionTimeRemain),
      fieldSize: racing.length,
    },
    player: playerIdx !== null ? (views.get(playerIdx) ?? null) : null,
    camera: {
      driver: cameraIdx !== null ? (views.get(cameraIdx) ?? null) : null,
      groupName:
        cameraGroup !== null
          ? (info?.camera_groups?.find((g) => g.group_num === cameraGroup)?.group_name ?? null)
          : null,
    },
    standings,
    battles,
    telemetry:
      carData && live
        ? {
            speedKph: live.speed !== null ? live.speed * 3.6 : null,
            speedMph: live.speed !== null ? live.speed * 2.236936 : null,
            gear: live.gear,
            rpm: live.rpm,
            throttlePct: live.throttle !== null ? live.throttle * 100 : null,
            brakePct: live.brake !== null ? live.brake * 100 : null,
          }
        : null,
    laps:
      carData && strategy
        ? {
            last: strategy.lapStats.last,
            best: strategy.lapStats.best,
            average: strategy.lapStats.average,
            trendPerLap: strategy.lapStats.trendPerLap,
          }
        : null,
    fuel:
      carData && (strategy || sess)
        ? {
            level: sess?.fuelLevel ?? null,
            pct: sess?.fuelLevelPct != null ? sess.fuelLevelPct * 100 : null,
            perLap: strategy?.fuel.perLapAverage ?? null,
            lapsOfFuel: strategy?.fuel.lapsOfFuel ?? null,
          }
        : null,
    // Aliases only point at cars that are on the standings, so the evaluator and
    // this tree always agree on who `player` and `camera` are.
    metrics: i.metrics
      ? buildMetricsTree(i.metrics, {
          standings,
          playerIdx: playerIdx !== null ? (views.get(playerIdx)?.carIdx ?? null) : null,
          cameraIdx: cameraIdx !== null ? (views.get(cameraIdx)?.carIdx ?? null) : null,
        })
      : {},
  };
}

function driverView(
  d: SessionDriver,
  car: CarState | undefined,
  playerIdx: number | null,
  cameraIdx: number | null,
): DriverView {
  const position = positive(car?.position);
  return {
    carIdx: d.car_idx,
    name: d.user_name,
    abbrevName: text(d.abbrev_name),
    carNumber: d.car_number,
    carName: d.car_screen_name,
    className: text(d.car_class_short_name),
    teamName: text(d.team_name),
    iRating: positive(d.irating),
    license: text(d.license_string),
    safetyRating:
      d.license_sub_level !== undefined && d.license_sub_level !== null && d.license_sub_level >= 0
        ? d.license_sub_level / 100
        : null,
    position,
    classPosition: positive(car?.classPosition),
    lapsCompleted: car ? nonNegative(car.lapCompleted) : null,
    lastLapTime: positive(car?.lastLapTime),
    bestLapTime: positive(car?.bestLapTime),
    gapToLeader: position !== null ? nonNegative(car?.gapToLeader) : null,
    interval: null,
    onPitRoad: car?.onPitRoad ?? false,
    pitStops: car?.pitStops ?? 0,
    isPlayer: d.car_idx === playerIdx,
    isOnCamera: d.car_idx === cameraIdx,
  };
}
