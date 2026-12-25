import type { Application } from 'express';
import { treeifyError, z } from 'zod';
import { WebSocketRouter } from '../entities/websocket-server.js';
import { obsRoom } from '../obs.js';

/** The request rides in `details`; `ObsService` validates its fields so a bad one is an `invalid` outcome. */
const SetDetailsSchema = z.record(z.string(), z.unknown());

const SIGN_IN = { type: 'system:error:unauthorized', message: 'Sign in to control OBS' };

/**
 * `obs:subscribe`, `obs:unsubscribe` and `obs:set` (Docs/Specs/obs-connection.md §3). A user sees and switches only
 * their own clients' OBS. `obs:changed` pushes the whole view.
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

  router.use('set', async function (req) {
    const user = await req.user();
    if (!user) return SIGN_IN;
    const details = SetDetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'obs:set needs the request in details',
        details: treeifyError(details.error),
      };
    }
    const result = await app.obs.switchScene(user.id, details.data);
    if (result.outcome === 'applied') {
      await app.shots?.noteScene(user.id, result.clientId, result.scene);
    }
    return { details: { ...result } };
  });

  return router;
}
