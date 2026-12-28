import type { Application } from 'express';
import type {
  DriverView,
  LiveStrategy,
  OverlayContext,
  StrategySnapshot,
} from '@iracing-engineer/types';

export const LIVE_SECTIONS = [
  'session',
  'player',
  'nearby',
  'standings',
  'battles',
  'metrics',
  'strategy',
] as const;
export type LiveSection = (typeof LIVE_SECTIONS)[number];

/** A user's live view: the overlay data for it, and its car's strategy. */
export interface LiveRead {
  context: OverlayContext;
  strategy: LiveStrategy | null;
}

const TIRES = { lf: 'left front', rf: 'right front', lr: 'left rear', rr: 'right rear' } as const;

function tireWords(tires: StrategySnapshot['pit']['service']['tiresRequested']): string | null {
  if (!tires) return null;
  const asked = (Object.keys(TIRES) as (keyof typeof TIRES)[]).filter((key) => tires[key]);
  if (asked.length === 4) return 'all four';
  return asked.length ? asked.map((key) => TIRES[key]).join(', ') : 'none';
}

export function strategyView(s: StrategySnapshot, windowOpen: boolean): LiveStrategy {
  const { recommendation: rec, service, lastStop, heldRepair } = s.pit;
  return {
    pit: {
      windowOpen,
      onPitRoad: s.onPitRoad,
      fuelNeededLitres: rec.fuelNeeded,
      suggestedAddLitres: rec.suggestedAdd,
      canFinishWithoutStop: rec.canFinishWithoutStop,
      marginLaps: rec.marginLaps,
      needsAdditionalStops: rec.needsAdditionalStops,
      safetyMarginLaps: rec.safetyMarginLaps,
      assumptions: rec.assumptions,
      missing: rec.missing,
    },
    service: {
      fuelLitres: service.pitSvFuel,
      tires: tireWords(service.tiresRequested),
      refuel: service.fuelFill,
      fastRepair: service.fastRepair,
      windscreenTearoff: service.windshieldTearoff,
      // The game stops reporting repair time once the driver leaves the car: the dashboard shows the held one.
      repairSeconds: service.repairLeft ?? heldRepair?.leftS ?? null,
      optionalRepairSeconds: service.optRepairLeft ?? heldRepair?.optLeftS ?? null,
    },
    lastStop: lastStop && {
      lap: lastStop.lap,
      pitRoadSeconds: lastStop.durationS,
      fuelAddedLitres: lastStop.fuelAdded,
      serviced: lastStop.serviced,
    },
    raceLapsRemaining: s.fuel.raceLapsRemaining,
    raceLapsEstimated: s.fuel.raceLapsEstimated,
    fuelConfidence: s.fuel.confidence,
  };
}

/** The cars just ahead of and behind the player by overall position, nearest first. */
function nearbyCars(context: OverlayContext, count: number) {
  const position = context.player?.position ?? null;
  if (position === null) return null;
  const placed = context.standings.filter(
    (car): car is DriverView & { position: number } => car.position !== null,
  );
  return {
    ahead: placed
      .filter((car) => car.position < position)
      .slice(-count)
      .reverse(),
    behind: placed.filter((car) => car.position > position).slice(0, count),
  };
}

/** The answer of `get_live`: `meta`, and only the sections asked for. */
export function liveSections(
  { context, strategy }: LiveRead,
  sections: readonly LiveSection[],
  nearby: number,
): Record<string, unknown> {
  const { meta, player, telemetry, laps, fuel } = context;
  const parts: Record<LiveSection, () => unknown> = {
    session: () => context.session,
    player: () => player && { ...player, telemetry, laps, fuel },
    nearby: () => nearbyCars(context, nearby),
    standings: () => context.standings,
    battles: () => context.battles,
    metrics: () => context.metrics,
    strategy: () => strategy,
  };
  return {
    meta: { generatedAt: meta.generatedAt, ageMs: meta.ageMs, stale: meta.stale },
    ...Object.fromEntries(sections.map((section) => [section, parts[section]()])),
  };
}

/** The view a user's dashboard shows; null without one. */
export function liveViewOf(app: Application, userId: number) {
  return app.liveViewers.viewFor(app.overlays.store.callerOf(userId) ?? { id: userId, groups: [] });
}

/**
 * The user's live view, the one their dashboard shows (a Live schedule's car, else their own), with their metrics; null
 * without one. Never sample data.
 */
export function createLiveReader(app: Application): (userId: number) => Promise<LiveRead | null> {
  return async (userId) => {
    const view = await liveViewOf(app, userId);
    const session = view && app.sessions.get(view.sessionKey);
    if (!view || !session) return null;
    const context = app.overlays.feedFor(view, userId, userId).current().context;
    const analysis = session.pipeline.analysisOf(view.carIdx);
    return {
      context,
      strategy: analysis
        ? strategyView(analysis.strategy.snapshot(), analysis.pitWindowOpen())
        : null,
    };
  };
}
