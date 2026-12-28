import { Router, type Application, type RequestHandler } from 'express';
import {
  AGENT_SCOPES,
  AGENT_TOKEN_LIMIT,
  AGENT_TOKEN_NAME_MAX,
  type AgentTokenList,
} from '@iracing-engineer/types';
import { z } from 'zod';
import { AgentTokens } from '../entities/mcp/tokens.js';
import { HTTPError } from '../errors/http.js';
import { ZodParamValidator } from '../middleware/validation.js';
import { parseBody } from './overlay-editor.js';

export interface AgentTokensRouterDeps {
  requireUser: RequestHandler;
}

class TokenLimitError extends HTTPError {
  override readonly expose = true;
  constructor() {
    super(`You can have at most ${AGENT_TOKEN_LIMIT} tokens. Revoke one first.`, 409);
    this.name = 'TokenLimitError';
    this.metadata = { code: 'token_limit' };
  }
}

const CreateSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'A token needs a name')
    .max(AGENT_TOKEN_NAME_MAX, `A name is at most ${AGENT_TOKEN_NAME_MAX} characters`)
    .refine((name) => !/[\u0000-\u001f\u007f]/.test(name), 'A name cannot hold control characters'),
  scopes: z.array(z.enum(AGENT_SCOPES)).min(1, 'A token needs at least one permission'),
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
});

const TokenParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * `/api/v1/agent-tokens` (Docs/Specs/mcp-server.md): the caller's own tokens. Browser sign-in only, so an agent
 * holding a token cannot make itself another.
 */
export function createAgentTokensRouter({ requireUser }: AgentTokensRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  const tokensOf = (app: Application) => new AgentTokens(app.dao.mcpTokens, app.dao.users);

  router.get('/', async (req, res) => {
    const tokens = await tokensOf(req.app).list(req.user!.id);
    const body: AgentTokenList = {
      tokens: await Promise.all(
        tokens.map(async (t) => ({ ...t, webhook: await req.app.agentWebhooks.get(t.id) })),
      ),
    };
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const created = await tokensOf(req.app).create(req.user!.id, parseBody(CreateSchema, req));
    if (created === 'limit') throw new TokenLimitError();
    res.set('Cache-Control', 'no-store').status(201).json(created);
  });

  router.delete('/:id', ZodParamValidator(TokenParams), async (req, res) => {
    if (!(await tokensOf(req.app).revoke(req.user!.id, Number(req.params.id))))
      throw new HTTPError('No such token', 404);
    // The webhook's row goes with the token; this ends a wait and drops what is queued at once.
    req.app.agentEvents.release(Number(req.params.id));
    req.app.agentWebhooks.forget(Number(req.params.id));
    res.status(204).end();
  });

  router.delete('/:id/webhook', ZodParamValidator(TokenParams), async (req, res) => {
    const id = Number(req.params.id);
    const own = (await tokensOf(req.app).list(req.user!.id)).some((t) => t.id === id);
    if (!own || !(await req.app.agentWebhooks.remove(id)))
      throw new HTTPError('No such webhook', 404);
    res.status(204).end();
  });

  return router;
}
