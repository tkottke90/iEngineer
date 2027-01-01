/** The Preferences pages' answers. Names, ids and tokens are invented. */
import type { AgentToken, AgentTokenCreated, Preferences } from '@iracing-engineer/types';
import { samples } from '../../../frontend/src/dashboard/samples';
import { APP_SHELL } from './app';

export const NOW = Date.parse('2026-05-16T18:00:00Z');

const USER = APP_SHELL['/api/v1/auth/me'] as Record<string, unknown>;

const CLIENTS = [
  {
    clientId: 'a1f4c9d2-0000-4000-8000-000000000001',
    registeredAt: '2026-03-02T19:15:00Z',
    lastSeenAt: '2026-05-16T17:59:00Z',
    connected: true,
    clientVersion: '1.6.0',
  },
  {
    clientId: '7be03a58-0000-4000-8000-000000000002',
    registeredAt: '2026-01-11T14:02:00Z',
    lastSeenAt: '2026-05-09T23:41:00Z',
    connected: false,
    clientVersion: '1.5.0',
  },
];

/** What the page shell and the General tab ask for, with the signed-in user changed by `over`. */
export function preferencesApi(
  over: Record<string, unknown> = {},
  preferences: Partial<Preferences> = {},
): Record<string, unknown> {
  return {
    ...APP_SHELL,
    '/api/v1/auth/me': { ...USER, ...over, preferences },
    '/api/v1/users/me/clients': { clients: CLIENTS },
    '/api/v1/dashboard': samples.none,
    '/api/v1/discord/link': { available: true, account: null },
  };
}

export const CHANNELS = { dashboard: samples.none };

export const TOKEN: AgentToken = {
  id: 1,
  name: 'Claude on my laptop',
  scopes: ['overlays:write', 'live:read'],
  createdAt: '2026-05-01T16:00:00Z',
  expiresAt: '2026-07-30T16:00:00Z',
  lastUsedAt: '2026-05-16T17:30:00Z',
  webhook: {
    url: 'https://agent.example.com/race-events',
    types: ['hero:pit_entry', 'hero:fuel_critical'],
    lastDeliveryAt: '2026-05-16T17:30:00Z',
    lastStatus: 'ok',
  },
};

export const CREATED: AgentTokenCreated = {
  token: { ...TOKEN, lastUsedAt: null, webhook: null },
  value: 'ie_mcp_EXAMPLE-ONLY-not-a-real-token-000000000',
};
