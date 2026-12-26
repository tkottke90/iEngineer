import type { Application } from 'express';
import { TriggerService, type Followed } from './entities/trigger-service.js';
import { isAdmin, type Viewer } from './entities/session-access.js';
import { currentRace } from './race.js';

/** The room a user's sockets join for `triggers:changed`. */
export const triggersRoom = (userId: number): string => `triggers:${userId}`;

/** The car the user's camera computer is in, if they may see it, with what the rules watch in it. */
export async function followCar(
  app: Application,
  user: Viewer,
  chosen: string | null,
): Promise<Followed | null> {
  const view = await app.liveViewers.viewFor(user);
  const inView = view ? app.sessionMembership.clientsIn(view.sessionKey, view.carIdx) : [];
  const clientId = chosen ?? (inView.length === 1 ? inView[0]! : null);
  const where = clientId ? app.sessionMembership.whereIs(clientId) : null;
  const session = where ? app.sessions.byBase(where.base) : null;
  const sessionKey = session?.key;
  if (!where || !session || !sessionKey) return null;
  const { base, carIdx } = where;
  const ownCar = view?.sessionKey === sessionKey && view.carIdx === carIdx;
  if (!ownCar && !isAdmin(user, app.config)) return null;

  const race = session.race.getSnapshot();
  const car = race.field[carIdx];
  const field = session.telemetry.session;
  return {
    base,
    carIdx,
    inCar: app.camera.getPresences().find((p) => p.clientId === clientId)?.inCar ?? false,
    observation: {
      car: car
        ? { onPitRoad: car.onPitRoad, trackSurface: car.trackSurface, status: car.status }
        : null,
      repairSeconds: session.carTelemetry(carIdx)?.session?.pitRepairLeft ?? null,
      flags: race.session?.flags ?? null,
      phase: race.session?.sessionPhase ?? null,
      precipitation: field?.precipitation ?? null,
      declaredWet: field?.declaredWet ?? null,
    },
    context: {
      allowed: app.sessionMembership.clientsIn(sessionKey, carIdx),
      race: currentRace(app, { sessionKey, carIdx }),
      session: session.telemetry.sessionInfo,
    },
  };
}

/**
 * Attaches broadcast triggers. Needs `app.dao`, `app.shots` and `app.camera`; the session registry, membership, live
 * viewers and channels are read when rules run.
 */
export function setupTriggers(app: Application) {
  const logger = app.logger.createChildLogger('triggers');
  /** Who is watching each user's room, to build their view for a push. */
  const viewers = new Map<number, Viewer>();
  const triggers = new TriggerService({
    dao: app.dao.triggers,
    shots: app.shots,
    follow: (user, chosen) => followCar(app, user, chosen),
    logger,
    onChange: (userId) => {
      const room = triggersRoom(userId);
      const viewer = viewers.get(userId);
      if (!viewer || !app.channels?.subscriberCount(room)) return;
      triggers
        .view(viewer)
        .then((view) =>
          app.channels.publish(room, { type: 'triggers:changed', details: { ...view } }),
        )
        .catch((err: unknown) => logger.warn('Pushing triggers failed', { error: String(err) }));
    },
  });
  app.triggers = triggers;
  app.triggerViewers = viewers;
  return triggers;
}
