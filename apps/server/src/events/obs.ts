import type { Application } from 'express';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { obsRoom } from '../obs.js';

const SIGN_IN = { type: 'system:error:unauthorized', message: 'Sign in to control OBS' };

/**
 * `obs:subscribe` and `obs:unsubscribe` (Docs/Specs/obs-connection.md §3). A user sees only their own clients' OBS;
 * scenes are switched by shots (`events/shots.ts`). `obs:changed` pushes the whole view.
 */
export function createObsEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();
  /** The room each socket joined, so it can leave without looking its user up again. */
  const rooms = new WeakMap<object, string>();

  router.use('subscribe', async function (req) {
    const user = await req.user();
    if (!user) return SIGN_IN;
    const room = obsRoom(user.id);
    rooms.set(this, room);
    app.channels.subscribe(room, this);
    return { details: { ...app.obs.viewFor(user.id) } };
  });

  router.use('unsubscribe', function () {
    const room = rooms.get(this);
    if (room) app.channels.unsubscribe(room, this);
  });

  return router;
}
