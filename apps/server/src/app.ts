import path from 'node:path';
import express, { type Application } from 'express';
import { apiRouter } from './routes/index.js';
import { configureFromSchema, LoggerConfigSchema } from '@tkottke90/logger';
import { ApiConfig, OverlaysConfigSchema, PipelineConfigSchema } from './types/config.js';
import { APP_NAME, loadServerConfig, publicUrlOf } from './config.js';
import http from 'http';
import { setupWebSockets } from './websockets.js';
import { createEventsRouter } from './events/index.js';
import cookieParser from 'cookie-parser';
import { isAuthConfigured, setupAuth } from './entities/auth-strategies.js';
import { AgentTokens } from './entities/mcp/tokens.js';
import { createLiveReader } from './mcp/live.js';
import { createMcpRouter } from './mcp/router.js';
import { setupAgents } from './mcp/setup.js';
import { setupDatabase } from './database.js';
import { setupDao } from './dao/index.js';
import { setupRedis } from './redis.js';
import { setupPersistence } from './persistence.js';
import { setupMetrics } from './metrics.js';
import { setupSchedules } from './schedules.js';
import { setupExplore } from './explore.js';
import { setupScheduleActuals } from './schedule-actuals.js';
import { setupScheduleLinks } from './schedule-links.js';
import { setupDiscord } from './discord.js';
import { setupTelemetry } from './telemetry.js';
import { spaFallback } from './spa.js';
import { setupClients } from './clients.js';
import { setupLiveViewers } from './live-viewers.js';
import { setupCamera } from './camera.js';
import { setupObs } from './obs.js';
import { setupShots } from './shots.js';
import { setupTriggers } from './triggers.js';
import { setupDashboard } from './dashboard.js';
import { setupRetention } from './retention.js';
import { setupRace } from './race.js';
import { setupRaceEventsFeed } from './race-events.js';
import { setupOverlays } from './overlays.js';
import { createOverlayRouter } from './handlers/overlays.js';
import { ChannelHub } from './entities/channel-hub.js';
import { error_middleware } from './middleware/error_handler.js';

// backend/public, resolved relative to src/ (tsx) or dist/ (compiled)
const publicDir = path.resolve(import.meta.dirname, '..', 'public');

export async function createApp() {
  const app = express();
  const server = http.createServer(app);

  setupConfig(app);
  // Before any middleware: cookie-session reads req.protocol when it sets the secure sign-in state cookie.
  app.set('trust proxy', app.config.getSection('api', ApiConfig).trustProxy ?? false);
  setupLogger(app);
  setupDatabase(app);
  setupDao(app);
  setupSchedules(app);
  setupRedis(app);
  setupPersistence(app);
  setupMetrics(app);
  setupClients(app);
  setupTelemetry(app);
  setupScheduleLinks(app);
  setupScheduleActuals(app);
  setupDiscord(app);
  await setupAuth(app);

  const wss = setupWebSockets(app, server);
  app.wss = wss;
  app.channels = new ChannelHub();
  setupLiveViewers(app);
  setupDashboard(app);
  setupRace(app);
  const stopRaceEventsFeed = setupRaceEventsFeed(app);
  setupExplore(app);
  setupRetention(app);
  setupOverlays(app);
  setupAgents(app);
  // A saved metric reaches its owner's overlays at once (Docs/Specs/metric-builder.md §5).
  app.metrics.onChange((ownerId) => app.overlays.metricsChanged(ownerId));
  setupCamera(app);
  setupObs(app);
  setupShots(app);
  setupTriggers(app);

  wss.use(createEventsRouter(app));

  // The overlay editor saves text files up to 1 MB and previews carry every unsaved buffer. Mounted first: a body is
  // parsed once, so the global parser below skips these requests.
  app.use(['/api/v1/overlays', '/api/v1/styles'], express.json({ limit: '10mb' }));
  // Discord signs the exact bytes of each interaction (Docs/Specs/discord-core.md §2): they stay raw for the check.
  app.use(
    '/api/v1/discord/interactions',
    express.raw({ type: 'application/json', limit: '100kb' }),
  );
  // Agents' tools (Docs/Specs/contracts/mcp.md): bearer tokens only. Ahead of the JSON parser below, so a body is
  // read only once the token is checked.
  app.use(
    '/mcp',
    createMcpRouter({
      enabled: isAuthConfigured,
      tokens: new AgentTokens(app.dao.mcpTokens, app.dao.users),
      store: () => app.overlays.requireStore(),
      previews: app.overlays.previews,
      renderer: app.overlays.renderer,
      metricsList: (ownerId) => app.overlays.metricsList(ownerId),
      live: createLiveReader(app),
      events: app.agentEvents,
      webhooks: app.agentWebhooks,
      publicUrl: () => publicUrlOf(app.config),
      logger: app.logger.createChildLogger('mcp'),
    }),
  );
  app.use(express.json());
  app.use('/api', apiRouter);
  // Overlays for OBS: public, cache-first, outside /api (Docs/Specs/contracts/overlays.md).
  app.use(
    '/o',
    createOverlayRouter({
      store: () => app.overlays.store,
      renderer: app.overlays.renderer,
      feedFor: (holderId, ownerId) => app.overlays.liveFeed(holderId, ownerId),
      previews: app.overlays.previews,
      metricsList: (ownerId) => app.overlays.metricsList(ownerId),
      assets: app.overlays.assets,
      charts: app.overlays.charts,
      cspExtra: app.config.getSection('overlays', OverlaysConfigSchema).cspExtra,
      logger: app.logger.createChildLogger('overlay-routes'),
    }),
  );
  app.use(express.static(publicDir));
  // The built frontend's deep links (`/race-control`) load the same page; the client routes from the address.
  app.use(spaFallback(publicDir));
  app.use(cookieParser());

  app.use(error_middleware);

  app.disable('x-powered-by');

  return {
    app,
    start: async () => {
      const { port, host } = app.config.getSection('api', ApiConfig);

      server.listen(port, host, () => {
        app.logger.info(`Http Server Started, listening for requests at http://${host}:${port}`);
        app.logger.info(
          `Websocket Server Started, listening for clients on http://${host}:${port}/ws`,
        );
      });

      // Built-ins are seeded in the background, retrying while PostgreSQL is down; startup never waits for it.
      void app.metrics.seed();
      app.rollup.start();
      void app.overlays.start();
      app.agentWebhooks.start();

      app.persistence.start({
        sources: () =>
          app.sessions.list().flatMap((context) =>
            [...context.pipeline.analyses.keys()].flatMap((carIdx) => {
              const telemetry = context.carTelemetry(carIdx);
              return telemetry
                ? [{ telemetry, carIdx, driverId: () => context.pipeline.cars.occupantId(carIdx) }]
                : [];
            }),
          ),
      });

      app.clientLastSeen.start();
      app.camera
        .start()
        .catch((err: unknown) =>
          app.logger.error('Camera service failed to start', { error: String(err) }),
        );

      app.shots.start();
      app.triggers.start();

      app.obs
        .start()
        .catch((err: unknown) =>
          app.logger.error('OBS service failed to start', { error: String(err) }),
        );

      // Until the registry loads no client is known, so nothing links; it retries while PostgreSQL is down.
      void app.clients.start();
      void app.clientCredentials.start();
      void app.sessionMembership.start();
      app.liveViewers
        .start()
        .catch((err: unknown) =>
          app.logger.error('Live viewers failed to start', { error: String(err) }),
        );

      // Links load before the sessions recover, which fires no transitions; the binder then resyncs what is live.
      await app.scheduleLinks.start();
      app.scheduleOffPlan.start();
      // Resume the sessions this server was in before the consumers replay into them. Both wait for Redis.
      await app.sessions.recover();
      void app.scheduleLinks.resyncLive();
      // After the sessions recover, so the first check does not take a running car for a silent one.
      app.discord?.alerts.start();
      app.sessions.start({
        idleMs: app.config.getSection('pipeline', PipelineConfigSchema).idleSessionMs,
      });
      void app.streams.start();
    },
    stop: async () => {
      app.logger.info('Shutting down');

      app.camera.stop();
      app.triggers.stop();
      app.shots.stop();
      app.obs.stop();
      await app.clientLastSeen.stop();
      app.clients.stop();
      app.clientCredentials.stop();
      app.sessionMembership.stop();
      app.scheduleLinks.stop();
      app.scheduleOffPlan.stop();
      app.discord?.alerts.stop();
      app.liveViewers.stop();
      app.agentEvents.stop();
      app.agentWebhooks.stop();
      app.sessions.stop();
      stopRaceEventsFeed();
      app.dashboard.stop();
      app.raceFeed.stop();
      await app.streams.stop();
      await app.persistence.stop();
      await app.metrics.stop();
      await app.scheduleActuals.stop();
      await app.explore.stop();
      await app.rollup.stop();
      await app.overlays.stop();
      await wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await app.redis.close();
    },
  };
}

/**
 * Sets up and attaches the config service to the application
 * @param app
 */
function setupConfig(app: Application) {
  app.config = loadServerConfig();
}

/**
 * Sets up the global logger and attaches it to the application
 * @param app
 */
function setupLogger(app: Application) {
  app.logger = configureFromSchema(APP_NAME, app.config.getSection('logging', LoggerConfigSchema));
}
