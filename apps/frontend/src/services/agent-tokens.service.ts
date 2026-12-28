import type { AgentTokenCreated, AgentTokenList, AgentTokenRequest } from '@iracing-engineer/types';
import { request, type Requester } from './schedules.service';

// The caller's agent tokens (Docs/Specs/mcp-server.md).

const BASE = '/api/v1/agent-tokens';

export function listAgentTokens(send: Requester = request): Promise<AgentTokenList> {
  return send('GET', BASE);
}

export function createAgentToken(
  body: AgentTokenRequest,
  send: Requester = request,
): Promise<AgentTokenCreated> {
  return send('POST', BASE, body);
}

export function revokeAgentToken(id: number, send: Requester = request): Promise<void> {
  return send('DELETE', `${BASE}/${id}`);
}

export function removeAgentWebhook(id: number, send: Requester = request): Promise<void> {
  return send('DELETE', `${BASE}/${id}/webhook`);
}

export const agentTokensApi = {
  list: listAgentTokens,
  create: createAgentToken,
  revoke: revokeAgentToken,
  removeWebhook: removeAgentWebhook,
};

export type AgentTokensApi = typeof agentTokensApi;
