// Ported from apps/hub-server/src/overlays/metrics/aliases.ts (Docs/Specs/server-overlays-serving.md).
import {
  ALL_ALIASES,
  CAR_ALIASES,
  DRIVER_ALIASES,
  SESSION_ALIAS,
  TEAMMATES,
} from '@iracing-engineer/types';
import type { Alias, CarAlias, DriverAlias } from '@iracing-engineer/types';
import type { MetricDefinition } from '../../../types/metrics.js';
import { SOURCES } from '../../../utils/metrics-whitelist.utils.js';

/**
 * Aliases say who a metric is about (Docs/Specs/overlay-metrics.md). They are
 * resolved from live standings and the occupancy of each car, never stored.
 */
// Shared with the frontend's overlay editor (the Metrics tab).
export { ALL_ALIASES, CAR_ALIASES, DRIVER_ALIASES, SESSION_ALIAS, TEAMMATES };
export type { Alias, CarAlias, DriverAlias };

/** A car, a driver, or the whole session (no target). */
export type AliasTarget =
  | { kind: 'car'; id: number }
  | { kind: 'driver'; id: string }
  | { kind: 'session' };

export const targetKey = (t: AliasTarget): string =>
  t.kind === 'session' ? 'session|' : `${t.kind}|${t.id}`;

export interface StandingRow {
  carIdx: number;
  position: number | null;
  classPosition: number | null;
  className: string | null;
}

export interface AliasContext {
  standings: readonly StandingRow[];
  playerIdx: number | null;
  cameraIdx: number | null;
  /** The driver in a car now, or null. */
  occupant: (carIdx: number) => string | null;
}

/** Cars with an overall position, in order. A car without one is skipped. */
function ranked(standings: readonly StandingRow[]): StandingRow[] {
  return standings
    .filter((s) => s.position !== null)
    .sort((a, b) => a.position! - b.position! || a.carIdx - b.carIdx);
}

export function resolveCars(ctx: AliasContext): Record<CarAlias, number | null> {
  const order = ranked(ctx.standings);
  const at = ctx.playerIdx === null ? -1 : order.findIndex((s) => s.carIdx === ctx.playerIdx);
  const me = at >= 0 ? order[at] : null;
  const classCars = me?.className ? order.filter((s) => s.className === me.className) : [];
  const inClass = classCars
    .filter((s) => s.classPosition !== null)
    .sort((a, b) => a.classPosition! - b.classPosition!);
  const mine = inClass.findIndex((s) => s.carIdx === ctx.playerIdx);
  return {
    player: ctx.playerIdx,
    camera: ctx.cameraIdx,
    ahead: at > 0 ? order[at - 1].carIdx : null,
    behind: at >= 0 && at < order.length - 1 ? order[at + 1].carIdx : null,
    leader: order[0]?.carIdx ?? null,
    classLeader: inClass[0]?.carIdx ?? null,
    classAhead: mine > 0 ? inClass[mine - 1].carIdx : null,
    classBehind: mine >= 0 ? (inClass[mine + 1]?.carIdx ?? null) : null,
  };
}

/**
 * The target of every car and driver alias for one metric. A source without a
 * car (the player's telemetry) cannot take a car target, so the player's alias
 * becomes the driver in the player's car and other car aliases have nobody.
 */
export function resolveTargets(
  ctx: AliasContext,
  def: Pick<MetricDefinition, 'source'>,
): Record<Alias, AliasTarget | null> {
  const cars = resolveCars(ctx);
  const driverOf = (carIdx: number | null): AliasTarget | null => {
    if (carIdx === null) return null;
    const id = ctx.occupant(carIdx);
    return id === null ? null : { kind: 'driver', id };
  };
  const hasCar = SOURCES[def.source].hasCar;
  const car = (alias: CarAlias): AliasTarget | null => {
    const idx = cars[alias];
    if (idx === null) return null;
    if (hasCar) return { kind: 'car', id: idx };
    return alias === 'player' ? driverOf(idx) : null;
  };
  return {
    player: car('player'),
    camera: car('camera'),
    ahead: car('ahead'),
    behind: car('behind'),
    leader: car('leader'),
    classLeader: car('classLeader'),
    classAhead: car('classAhead'),
    classBehind: car('classBehind'),
    current: driverOf(cars.player),
    cameraDriver: driverOf(cars.camera),
    session: { kind: 'session' },
  };
}

/** Cars within `radius` overall positions of the player, kept warm so an overtake never shows `pending`. */
export function neighbourCars(ctx: AliasContext, radius = 2): number[] {
  const order = ranked(ctx.standings);
  const at = ctx.playerIdx === null ? -1 : order.findIndex((s) => s.carIdx === ctx.playerIdx);
  if (at < 0) return [];
  const near = order.slice(Math.max(0, at - radius), at + radius + 1).map((s) => s.carIdx);
  const { classAhead, classBehind } = resolveCars(ctx);
  return [...new Set([...near, classAhead, classBehind])].filter(
    (i): i is number => i !== null && i !== ctx.playerIdx,
  );
}
