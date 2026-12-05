import { logger } from '../logger.js';

/**
 * Start the telemetry pipeline exactly once per process. Called when the Hono
 * app module loads (production: the built server entry imports src/api.ts) and
 * from the Vite dev plugin. Never throws; failures are logged.
 */
export function ensurePipelineStarted(): void {
  if (process.env.HUB_DISABLE_PIPELINE === '1') return;
  import('../server-init.js')
    .then((m) => m.startPipeline())
    .catch((err) => logger.error('[hub] Pipeline failed to start', { error: String(err) }));
}
