import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { Router, type Request, type RequestHandler } from 'express';
import type { AgentTokens } from '../entities/mcp/tokens.js';
import { RateLimit } from './rate-limit.js';
import { createMcpServerFactory, type McpDeps } from './server.js';

export interface McpRouterDeps extends McpDeps {
  /** False turns the endpoint off: tokens are only made by signed-in users. */
  enabled: () => boolean;
  /** The configured public origin, or null: the address the agent connected to is used. */
  publicUrl: () => string | null;
  tokens: Pick<AgentTokens, 'verify'>;
}

const CALLS_PER_MINUTE = 120;

/** A browser sends Origin; agents do not. A page on another site may not use this endpoint. */
function originAllowed(req: Request, address: string): boolean {
  const origin = req.headers.origin;
  return !origin || origin === address;
}

/** A JSON-RPC shaped refusal, which MCP clients show. */
const refuse = (res: Parameters<RequestHandler>[1], status: number, message: string) =>
  void res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });

/**
 * `POST /mcp` (Docs/Specs/contracts/mcp.md): MCP Streamable HTTP without sessions, so each request builds its own
 * server for its token. Bearer tokens only; cookies are never read here.
 */
export function createMcpRouter(deps: McpRouterDeps): Router {
  const router = Router();
  const serverFor = createMcpServerFactory(deps);
  const calls = new RateLimit(CALLS_PER_MINUTE, 60_000);
  // Previews carry whole files. Parsed only after the token is checked.
  const body = express.json({ limit: '10mb' });

  router.all('/', async (req, res, next) => {
    if (!deps.enabled()) return refuse(res, 404, 'Not found');
    const address = deps.publicUrl() ?? `${req.protocol}://${req.headers.host}`;
    if (!originAllowed(req, address)) return refuse(res, 403, 'Origin not allowed');
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      return refuse(res, 405, 'Method not allowed');
    }

    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    let agent;
    try {
      agent = token ? await deps.tokens.verify(token) : null;
    } catch (error) {
      deps.logger.warn('Could not check an agent token', { error: String(error) });
      return refuse(res, 503, 'The server cannot check tokens right now');
    }
    if (!agent) {
      res.set('WWW-Authenticate', 'Bearer');
      return refuse(res, 401, 'A valid agent token is required');
    }
    if (!calls.take(agent.tokenId)) {
      res.set('Retry-After', '60');
      return refuse(res, 429, 'Too many calls. Wait a minute.');
    }

    body(req, res, (parseError?: unknown) => {
      if (parseError) return next(parseError);
      const server = serverFor({ ...agent, address });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      server
        .connect(transport)
        .then(() => transport.handleRequest(req, res, req.body))
        .catch(next);
    });
  });

  router.use((_req, res) => refuse(res, 404, 'Not found'));

  return router;
}
