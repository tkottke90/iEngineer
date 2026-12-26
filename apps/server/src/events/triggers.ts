import type { Application } from 'express';
import type { WebSocket } from 'ws';
import { treeifyError, z } from 'zod';
import type { Viewer } from '../entities/session-access.js';
import { WebSocketRouter, type WSRequest } from '../entities/websocket-server.js';
import { triggersRoom } from '../triggers.js';

/** Fields are checked by `TriggerService`, so a bad one is a reply with a reason. */
const DetailsSchema = z.record(z.string(), z.unknown());

const SIGN_IN = { type: 'system:error:unauthorized', message: 'Sign in to use triggers' };

/** `triggers:*`: each user's own rules and master switch. `triggers:changed` pushes the whole view. */
export function createTriggerEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();
  const rooms = new WeakMap<object, string>();

  const use = (
    name: string,
    handle: (user: Viewer, details: Record<string, unknown>, ws: WebSocket) => Promise<object>,
  ) =>
    router.use(name, async function (req: WSRequest) {
      const user = await req.user();
      if (!user) return SIGN_IN;
      const details = DetailsSchema.safeParse(req.payload.details ?? {});
      if (!details.success) {
        return {
          type: 'system:error:invalid-message',
          message: `triggers:${name} could not read its details`,
          details: treeifyError(details.error),
        };
      }
      return { details: { ...(await handle(user, details.data, this)) } };
    });

  use('subscribe', async (user, _details, ws) => {
    const room = triggersRoom(user.id);
    rooms.set(ws, room);
    app.triggerViewers.set(user.id, { id: user.id, groups: user.groups });
    app.channels.subscribe(room, ws);
    return app.triggers.view(user);
  });

  router.use('unsubscribe', function () {
    const room = rooms.get(this);
    if (room) app.channels.unsubscribe(room, this);
  });

  use('arm', (user, d) => app.triggers.arm({ id: user.id, groups: user.groups }, d.armed));
  use('save', (user, d) => app.triggers.save(user.id, d));
  use('enable', (user, d) => app.triggers.enable(user.id, d.id, d.enabled));
  use('move', (user, d) => app.triggers.move(user.id, d.id, d.up));
  use('delete', (user, d) => app.triggers.delete(user.id, d.id));
  use('delay', (user, d) => app.triggers.setDelay(user.id, d.ms));

  return router;
}
