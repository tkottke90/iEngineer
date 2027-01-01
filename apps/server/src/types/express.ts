import type { ConfigManager } from '@tkottke90/config-manager';
import type { NamespacedLogger } from '@tkottke90/logger';
import { Db } from '../database';
import { Daos } from '../dao';
import type { UserDTO } from '../dto/users.dto.js';
import type { RedisService } from '../entities/redis-service.js';
import type { StreamConsumer } from '../entities/stream-consumer.js';
import type { CameraService } from '../entities/camera-service.js';
import type { RaceEventPublisher } from '../entities/race-event-publisher.js';
import type { SessionRegistry } from '../entities/session-registry.js';
import type { WsServer } from '../entities/websocket-server.js';
import type { ChannelHub } from '../entities/channel-hub.js';
import type { DashboardFeed } from '../dashboard.js';
import type { RaceFeed } from '../race.js';
import type { MetricsService } from '../entities/metrics/metrics-service.js';
import type { ExploreService } from '../entities/explore/explore-service.js';
import type { OverlayService } from '../entities/overlays/overlay-service.js';
import type { FuelSettingsStore } from '../entities/fuel-settings.js';

// passport types req.user as the global Express.User, which can only be augmented through its namespace. The auth
// strategies always authenticate a UserDTO.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface User extends UserDTO {}
  }
}

declare module 'express-serve-static-core' {
  interface Application {
    logger: NamespacedLogger;
    config: ConfigManager;
    database: Db;
    dao: Daos;
    redis: RedisService;
    /** The live sessions, one context each (Docs/Specs/concurrent-sessions.md). */
    sessions: SessionRegistry;
    streams: StreamConsumer;
    camera: CameraService;
    obs: import('../entities/obs-service.js').ObsService;
    shots: import('../entities/shot-service.js').ShotService;
    triggers: import('../entities/trigger-service.js').TriggerService;
    triggerViewers: Map<number, import('../entities/session-access.js').Viewer>;
    /** When each desktop client was last seen (Docs/Specs/preferences.md §1). */
    clientLastSeen: import('../entities/client-last-seen.js').ClientLastSeen;
    raceEvents: RaceEventPublisher;
    persistence: import('../entities/persistence.js').Persistence;
    wss: WsServer;
    channels: ChannelHub;
    dashboard: DashboardFeed;
    raceFeed: RaceFeed;
    metrics: MetricsService;
    explore: ExploreService;
    rollup: import('../entities/retention/sample-rollup.js').SampleRollup;
    overlays: OverlayService;
    fuelSettings: FuelSettingsStore;
    schedules: import('../entities/schedules/schedule-service.js').ScheduleService;
    clients: import('../entities/client-registry.js').ClientRegistry;
    /** Each registered client's Redis user (Docs/Specs/client-redis-credentials.md). */
    clientCredentials: import('../entities/client-credentials.js').ClientCredentials;
    iracingLinker: import('../entities/iracing-linker.js').IracingLinker;
    /** Live session membership (Docs/Specs/session-bindings.md §2). */
    sessionMembership: import('../entities/session-membership.js').SessionMembership;
    scheduleLinks: import('../entities/schedules/schedule-links.js').ScheduleLinks;
    scheduleActuals: import('../entities/schedules/actuals-service.js').ScheduleActualsService;
    scheduleForecast: import('../entities/schedules/forecast-service.js').ScheduleForecastService;
    scheduleOffPlan: import('../entities/schedules/off-plan-watcher.js').ScheduleOffPlan;
    /** Each live socket's view of the live session (Docs/Specs/live-views.md). */
    liveViewers: import('../entities/live-viewers.js').LiveViewers;
    agentEvents: import('../mcp/events.js').AgentEventLog;
    agentWebhooks: import('../mcp/webhooks.js').AgentWebhooks;
    /** What a schedule's page shows about its alerts (Docs/Specs/discord-schedule-alerts.md §2). */
    scheduleAlertStatus: import('../entities/schedules/alert-status.js').ScheduleAlertStatus;
    /** Users' Discord bots and the features on them (Docs/Specs/discord-core.md); null while Discord is off. */
    discord: {
      bots: import('../entities/discord/bots.js').DiscordBots;
      features: import('../entities/discord/features.js').DiscordFeatures;
      testMessage: import('../entities/discord/features/test-message.js').TestMessage;
      link: import('../entities/discord/oauth.js').DiscordLink;
      alerts: import('../entities/schedules/alert-runner.js').AlertRunner;
    } | null;
    start: () => void;
  }

  interface Request {
    logger: NamespacedLogger;
  }
}
