import type Redis from 'ioredis';
import type { HubPipeline, ChangeReason } from '../pipeline/hub-pipeline.js';
import type { PersistenceQueue } from '../persistence/queue.js';
import type { CameraService } from '../camera/camera-service.js';
import type { OverlayDataFeed } from '../overlays/data-feed.js';
import type { OverlayStore } from '../overlays/store.js';

/**
 * Process-wide handles to the running pipeline, shared with HTTP routes and
 * page loaders. Anchored on globalThis so every module graph (Vite dev SSR,
 * the built server) sees the same instance.
 */
export interface HubRuntime {
  pipeline: HubPipeline;
  persistence: PersistenceQueue;
  camera: CameraService;
  overlayFeed: OverlayDataFeed;
  overlays: OverlayStore;
  commandConn: Redis;
  migrations: { state: 'pending' | 'ok' | 'failed'; error: string | null; applied: string[] };
  /** Subscribe to pipeline changes; returns an unsubscribe function. */
  onChange: (listener: (reason: ChangeReason) => void) => () => void;
}

const KEY = Symbol.for('iracing-engineer.hub-runtime');
type G = typeof globalThis & { [KEY]?: HubRuntime };

export function setRuntime(runtime: HubRuntime): HubRuntime {
  (globalThis as G)[KEY] = runtime;
  return runtime;
}

export function getRuntime(): HubRuntime | undefined {
  return (globalThis as G)[KEY];
}
