import type { Application } from 'express';
import type { WebSocket } from 'ws';
import { parseShotContent } from '@iracing-engineer/types';
import { treeifyError, z } from 'zod';
import type { TakeContext } from '../entities/shot-service.js';
import { WebSocketRouter, type WSRequest } from '../entities/websocket-server.js';
import { currentRace } from '../race.js';
import { shotsRoom } from '../shots.js';

/** Fields are checked by `ShotService`, so a bad one is a reply with a reason. */
const DetailsSchema = z.record(z.string(), z.unknown());

const SIGN_IN = { type: 'system:error:unauthorized', message: 'Sign in to use shots' };

/** What the socket's view lets a shot command, and what its roles mean (Docs/Specs/contracts/shots.md). */
export function takeContext(app: Application, ws: WebSocket): TakeContext {
  const view = app.liveViewers.viewOf(ws);
  if (!view) return { allowed: [], race: { hero: null, field: {} }, session: null };
  return {
    allowed: app.sessionMembership.clientsIn(view.sessionKey, view.carIdx),
    race: currentRace(app, view),
    session: app.sessions.get(view.sessionKey)?.telemetry.sessionInfo ?? null,
  };
}

/** `shots:*`: each user's own shots, computers and history. `shots:changed` pushes the whole view. */
export function createShotEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();
  /** The room each socket joined, so it can leave without looking its user up again. */
  const rooms = new WeakMap<object, string>();

  /** A handler for a signed-in user's request with `details`. */
  const use = (
    name: string,
    handle: (
      userId: number,
      details: Record<string, unknown>,
      ws: WebSocket,
    ) => Promise<object | null>,
  ) =>
    router.use(name, async function (req: WSRequest) {
      const user = await req.user();
      if (!user) return SIGN_IN;
      const details = DetailsSchema.safeParse(req.payload.details ?? {});
      const reply = details.success ? await handle(user.id, details.data, this) : null;
      if (!reply) {
        return {
          type: 'system:error:invalid-message',
          message: `shots:${name} could not read its details`,
          ...(details.success ? {} : { details: treeifyError(details.error) }),
        };
      }
      return { details: { ...reply } };
    });

  use('subscribe', async (userId, _details, ws) => {
    const room = shotsRoom(userId);
    rooms.set(ws, room);
    app.channels.subscribe(room, ws);
    return app.shots.view(userId);
  });

  router.use('unsubscribe', function () {
    const room = rooms.get(this);
    if (room) app.channels.unsubscribe(room, this);
  });

  use('take', async (userId, details, ws) => {
    const content = parseShotContent(details.content);
    return content ? app.shots.take(userId, content, takeContext(app, ws)) : null;
  });
  use('back', (userId, _details, ws) => app.shots.back(userId, takeContext(app, ws)));
  use('save', (userId, details) => app.shots.save(userId, details));
  use('delete', (userId, details) => app.shots.delete(userId, details.id));
  use('computers', (userId, details, ws) =>
    app.shots.setComputers(userId, details, takeContext(app, ws).allowed),
  );

  return router;
}
