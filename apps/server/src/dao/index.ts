import { Application } from 'express';
import type { Db } from '../prisma/db.js';
import { UserDao } from './users.dao.js';
import { RaceEventsDao } from './race-events.dao.js';
import { FuelSettingsDao } from './fuel-settings.dao.js';
import { ClientDao } from './clients.dao.js';
import { UserSessionsDao } from './user-sessions.dao.js';
import { SchedulesDao } from './schedules.dao.js';
import { DiscordBotsDao } from './discord-bots.dao.js';
import { LapsDao } from './laps.dao.js';
import { StopsDao } from './stops.dao.js';
import { ShotsDao } from './shots.dao.js';
import { TriggersDao } from './triggers.dao.js';
import { TeamDao } from './team.dao.js';
import { McpTokensDao } from './mcp-tokens.dao.js';
import { McpWebhooksDao } from './mcp-webhooks.dao.js';
import { ScheduleAlertsDao } from './schedule-alerts.dao.js';

export function DaoList(db: Db) {
  return {
    users: UserDao.createInstance(db),
    raceEvents: RaceEventsDao.createInstance(db),
    fuelSettings: FuelSettingsDao.createInstance(db),
    clients: ClientDao.createInstance(db),
    userSessions: UserSessionsDao.createInstance(db),
    schedules: SchedulesDao.createInstance(db),
    scheduleAlerts: ScheduleAlertsDao.createInstance(db),
    discordBots: DiscordBotsDao.createInstance(db),
    laps: LapsDao.createInstance(db),
    stops: StopsDao.createInstance(db),
    shots: ShotsDao.createInstance(db),
    triggers: TriggersDao.createInstance(db),
    team: TeamDao.createInstance(db),
    mcpTokens: McpTokensDao.createInstance(db),
    mcpWebhooks: McpWebhooksDao.createInstance(db),
  } as const;
}

export function setupDao(app: Application) {
  app.dao = DaoList(app.database);
}

export type Daos = ReturnType<typeof DaoList>;
