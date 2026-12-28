import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AGENT_EVENT_TYPES } from '@iracing-engineer/types';
import { z } from 'zod';
import type { AgentWebhooks } from './webhooks.js';

type Run = (tool: string, work: () => Promise<unknown>) => Promise<CallToolResult>;

export function registerWebhookTools(
  server: McpServer,
  tokenId: number,
  webhooks: Pick<AgentWebhooks, 'set' | 'get' | 'remove'>,
  run: Run,
): void {
  server.registerTool(
    'set_event_webhook',
    {
      description:
        'Has the server POST your live events to a URL, for a service that can receive HTTP requests (a chat ' +
        'client cannot: use wait_for_events). Replaces this token’s webhook. Answers a signing secret once. ' +
        'Only set a URL your user gave you.',
      inputSchema: {
        url: z.string().max(2000).describe('A public HTTPS URL, or a host the operator allows'),
        types: z
          .array(z.enum(AGENT_EVENT_TYPES))
          .default([])
          .describe('Only these events; empty for session events and your car’s'),
      },
    },
    (input) => run('set_event_webhook', () => webhooks.set(tokenId, input.url, input.types)),
  );
  server.registerTool(
    'get_event_webhook',
    {
      description: 'This token’s webhook and how its last delivery went.',
      annotations: { readOnlyHint: true },
    },
    () => run('get_event_webhook', async () => ({ webhook: await webhooks.get(tokenId) })),
  );
  server.registerTool(
    'remove_event_webhook',
    { description: 'Stops sending this token’s events and drops what is queued.' },
    () => run('remove_event_webhook', async () => ({ removed: await webhooks.remove(tokenId) })),
  );
}
