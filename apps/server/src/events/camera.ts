import { treeifyError, z } from 'zod';
import { WebSocketRouter } from '../entities/websocket-server.js';
import type { CameraService } from '../entities/camera-service.js';

/** The request rides in `details`; `CameraService` validates its fields so a bad one is an `invalid` outcome. */
const CameraSetDetailsSchema = z.record(z.string(), z.unknown());

/** What every dashboard shows: the connected clients and the last command's outcome. */
export function cameraStatus(camera: CameraService) {
  return { presences: camera.getPresences(), lastCommand: camera.getLastCommand() };
}

export function createCameraEvents(camera: CameraService): WebSocketRouter {
  const router = new WebSocketRouter();

  router.use('current', () => ({ details: cameraStatus(camera) }));

  // Moving a driver's view is an action on someone else's screen, so it needs a signed-in user.
  router.use('set', async (req) => {
    if (!(await req.user())) {
      return { type: 'system:error:unauthorized', message: 'Sign in to switch cameras' };
    }

    const details = CameraSetDetailsSchema.safeParse(req.payload.details);
    if (!details.success) {
      return {
        type: 'system:error:invalid-message',
        message: 'camera:set needs the request in details',
        details: treeifyError(details.error)
      };
    }

    return { details: { ...(await camera.switchCamera(details.data)) } };
  });

  return router;
}
