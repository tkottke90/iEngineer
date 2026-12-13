import type { Application } from 'express';
import { CameraService } from './entities/camera-service.js';
import type { WsServer } from './entities/websocket-server.js';
import { cameraStatus } from './events/camera.js';

/** Attaches camera control. Every change (presence, a command's outcome) is broadcast as `camera:status`. */
export function setupCamera(app: Application, wss: WsServer) {
  const camera = new CameraService(
    app.redis.command,
    app.redis.duplicate('camera-ack'),
    app.logger.createChildLogger('camera'),
    {
      sessionInfo: () => app.telemetry.sessionInfo,
      onChange: () => wss.broadcast({ type: 'camera:status', details: cameraStatus(camera) })
    }
  );

  app.camera = camera;

  return camera;
}
