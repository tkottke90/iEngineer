import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { stub, type SinonStub } from 'sinon';
import { error_middleware } from '../../src/middleware/error_handler.js';

export interface RouterResult {
  status: number;
  body: unknown;
}

/** A requireUser that lets every request through. */
export const passUser: RequestHandler = (_req, _res, next) => next();

/** A requireUser that refuses every request, as the real one does without a session. */
export const refuseUser: RequestHandler = (_req, res) => void res.status(401).json({ message: 'Sign in required' });

/**
 * Runs one request through a router with plain request/response objects (no network). `app` stands in for
 * `req.app`. An error the router passes on goes through the real error_middleware, so the result is what a client
 * would receive.
 */
export function callRouter(
  router: RequestHandler,
  app: Record<string, unknown>,
  method: string,
  url: string,
  init: { query?: Record<string, unknown>; body?: unknown } = {},
): Promise<RouterResult> {
  return new Promise((resolve, reject) => {
    const logger = { warn: stub(), error: stub() };
    const res = {
      statusCode: 200,
      headersSent: false,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        resolve({ status: this.statusCode, body });
        return this;
      },
      end() {
        resolve({ status: this.statusCode, body: undefined });
        return this;
      },
    };
    const req = {
      method,
      url,
      originalUrl: url,
      headers: {},
      query: init.query ?? {},
      body: init.body,
      app: { logger, ...app },
      logger,
    };
    const next: NextFunction = (err?: unknown) => {
      if (err === undefined || err === 'route' || err === 'router') return reject(new Error(`no route for ${method} ${url}`));
      error_middleware(err, req as unknown as Request, res as unknown as Response, () => reject(err));
    };
    router(req as unknown as Request, res as unknown as Response, next);
  });
}

export type { SinonStub };
