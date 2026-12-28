import type { Application } from 'express';
import { AgentTokens } from '../entities/mcp/tokens.js';
import { McpConfigSchema } from '../types/config.js';
import { AgentEventLog, type EventCars } from './events.js';
import { liveViewOf } from './live.js';
import { AgentWebhooks } from './webhooks.js';

/**
 * The agents' event log and webhooks (Docs/Specs/mcp-server.md, Events). Needs `app.raceEvents`, `app.liveViewers` and
 * `app.sessions`; the webhooks are started with the server.
 */
export function setupAgents(app: Application): void {
  const viewOf = (userId: number) => liveViewOf(app, userId);
  const subscribe = app.raceEvents.onPublish.bind(app.raceEvents);
  const carsOf = (sessionKey: string): EventCars => {
    const context = app.sessions.get(sessionKey);
    const field = context?.race.getSnapshot().field;
    return {
      playerCar: context?.playerCar() ?? null,
      car: (carIdx) => field?.[carIdx] ?? null,
    };
  };
  const tokens = new AgentTokens(app.dao.mcpTokens, app.dao.users);

  app.agentEvents = new AgentEventLog({ subscribe, viewOf, carsOf });
  app.agentWebhooks = new AgentWebhooks({
    dao: () => app.dao.mcpWebhooks,
    userOf: (tokenId) => tokens.userOfWorking(tokenId),
    subscribe,
    viewOf,
    isLive: (sessionKey) => app.sessions.get(sessionKey) !== null,
    carsOf,
    allowedHosts: () => app.config.getSection('mcp', McpConfigSchema).webhookAllowedHosts,
    logger: app.logger.createChildLogger('mcp-webhooks'),
  });
}
