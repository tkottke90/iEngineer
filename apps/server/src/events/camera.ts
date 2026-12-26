import type { Application } from 'express';
import type { WebSocket } from 'ws';
import type { CameraActionResult } from '@iracing-engineer/types';
import { treeifyError, z } from 'zod';
import { WebSocketRouter } from '../entities/websocket-server.js';

/** The request rides in `details`; `CameraService` validates its fields so a bad one is an `invalid` outcome. */
const CameraSetDetailsSchema = z.record(z.string(), z.unknown());

/** The clients in the car the socket views; none while it is parked or on no live feed. */
function clientsOf(app: Application, ws: WebSocket): string[] {
  const view = app.liveViewers.viewOf(ws);
  return view ? app.sessionMembership.clientsIn(view.sessionKey, view.carIdx) : [];
}

/** What a socket's camera panel shows: its car's connected clients and their last command. */
export function cameraStatus(app: Application, ws: WebSocket) {
  const clients = clientsOf(app, ws);
  return {
    presences: app.camera.getPresences().filter((p) => clients.includes(p.clientId)),
    lastCommand: app.camera.lastCommandOf(clients),
  };
}

/** A request refused before it reached the camera service; `request()` resolves only on `camera:set:reply`. */
function refused(details: Record<string, unknown>, reason: string): CameraActionResult {
  const target = details.targetClientId;
  return {
    id: null,
    targetClientId: typeof target === 'string' && target !== '' ? target : null,
    outcome: 'invalid',
    reason,
    carNumber: String(details.carNumber ?? ''),
    group: Number(details.group ?? 0),
    camera: Number(details.camera ?? 0),
    at: Date.now(),
  };
}

/**
 * `camera:current` and `camera:set`, scoped to the car the socket views (Docs/Specs/live-views.md §3): a user sees and
 * commands only the clients in their own car; an admin reaches any car through the car picker.
 */
export function createCameraEvents(app: Application): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('current', function () {
    return { details: cameraStatus(app, this) };
  });

  // Moving a driver's view is an action on someone else's screen, so it needs a signed-in user.
  router.use('set', async function (req) {
    const user = await req.user();
    if (!user) {
      return { type: 'system:error:unauthorized', message: 'Sign in to switch cameras' };
    }

    const details = CameraSetDetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'camera:set needs the request in details',
        details: treeifyError(details.error),
      };
    }

    if (!app.liveViewers.viewOf(this)) {
      return { details: { ...refused(details.data, 'No live session for you') } };
    }
    const view = app.liveViewers.viewOf(this)!;
    const sessionInfo = app.sessions.get(view.sessionKey)?.telemetry.sessionInfo ?? null;
    const allowed = clientsOf(app, this);
    const result = await app.camera.switchCamera(details.data, allowed, sessionInfo);
    const group = sessionInfo?.camera_groups?.find((g) => g?.group_num === result.group);
    if (result.outcome === 'applied' && result.targetClientId && group) {
      await app.shots?.noteCamera(
        user.id,
        result.targetClientId,
        {
          car: result.follow ? { role: result.follow } : { number: result.carNumber },
          groupName: group.group_name,
        },
        allowed,
      );
    }
    return { details: { ...result } };
  });

  router.use('ui', async function (req) {
    if (!(await req.user())) {
      return { type: 'system:error:unauthorized', message: 'Sign in to control iRacing' };
    }
    const result = await app.camera.setUi(req.payload.details, clientsOf(app, this));
    return { details: { ...result } };
  });

  return router;
}
