import { defineAction, serverRoute } from 'hono-preact';
import type {
  CameraActionResult,
  CameraSwitchRequest,
  DashboardDTO,
} from '@iracing-engineer/types';
import { dashboardChannel } from '../realtime/channels.js';
import { currentDashboard } from '../dashboard/current.js';
import { getRuntime } from '../server/runtime.js';

const route = serverRoute('/');

export const serverLoaders = {
  /**
   * Live race-control snapshot. Re-runs on every publish to the dashboard
   * channel (throttled server-side) and streams to the browser over SSE.
   */
  dashboard: route.liveLoader<DashboardDTO>({
    topic: () => dashboardChannel.key(),
    load: async () => currentDashboard(),
  }),
};

export const serverActions = {
  /** Publish a camera:command and wait for the racing client's ack. */
  switchCamera: defineAction<CameraSwitchRequest, CameraActionResult>(async (_ctx, payload) => {
    const rt = getRuntime();
    if (!rt) {
      return {
        id: null,
        targetClientId: payload?.targetClientId ?? null,
        outcome: 'not_connected',
        reason: 'Hub pipeline is not running',
        carNumber: String(payload?.carNumber ?? ''),
        group: Number(payload?.group ?? 0),
        camera: Number(payload?.camera ?? 0),
        at: Date.now(),
      };
    }
    return rt.camera.switchCamera(payload);
  }),
};
