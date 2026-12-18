import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { stub, type SinonStub } from 'sinon';
import { error_middleware } from '../../src/middleware/error_handler.js';

export interface RouterResult {
  status: number;
  body: unknown;
}

/** A requireUser that lets every request through. */
export const passUser: RequestHandler = (_req, _res, next) => next();

/** A requireUser that signs every request in as `user`, as the real one does with a session. */
export function asUser(user: {
  id: number;
  displayName: string;
  groups: string[];
}): RequestHandler {
  return (req, _res, next) => {
    req.user = user as Express.User;
    next();
  };
}

/** A requireUser that refuses every request, as the real one does without a session. */
export const refuseUser: RequestHandler = (_req, res) =>
  void res.status(401).json({ message: 'Sign in required' });

export interface RawRouterResult extends RouterResult {
  /** Response headers, lower-case names. */
  headers: Record<string, string>;
}

/**
 * Runs one request through a router with plain request/response objects (no network). `app` stands in for
 * `req.app`. An error the router passes on goes through the real error_middleware, so the result is what a client
 * would receive. The query is parsed from `url` unless given.
 */
export function callRouter(
  router: RequestHandler,
  app: Record<string, unknown>,
  method: string,
  url: string,
  init: { query?: Record<string, unknown>; body?: unknown; headers?: Record<string, string> } = {},
): Promise<RouterResult> {
  return callRouterRaw(router, app, method, url, init).then(({ status, body }) => ({
    status,
    body,
  }));
}

/** As callRouter, with the response headers. */
export function callRouterRaw(
  router: RequestHandler,
  app: Record<string, unknown>,
  method: string,
  url: string,
  init: { query?: Record<string, unknown>; body?: unknown; headers?: Record<string, string> } = {},
): Promise<RawRouterResult> {
  return new Promise((resolve, reject) => {
    const logger = { warn: stub(), error: stub() };
    const headers: Record<string, string> = {};
    const finish = (status: number, body: unknown) => resolve({ status, body, headers });
    const res = {
      statusCode: 200,
      headersSent: false,
      locals: {} as Record<string, unknown>,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      set(name: string, value: string) {
        headers[name.toLowerCase()] = String(value);
        return this;
      },
      setHeader(name: string, value: string) {
        return this.set(name, value);
      },
      header(name: string, value: string) {
        return this.set(name, value);
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      type(value: string) {
        return this.set('content-type', value);
      },
      json(body: unknown) {
        finish(this.statusCode, body);
        return this;
      },
      send(body: unknown) {
        finish(this.statusCode, Buffer.isBuffer(body) ? body.toString() : body);
        return this;
      },
      redirect(status: number, location: string) {
        this.statusCode = status;
        this.set('location', location);
        finish(status, undefined);
        return this;
      },
      end() {
        finish(this.statusCode, undefined);
        return this;
      },
    };
    const parsed = new URL(url, 'http://test.local');
    const req = {
      method,
      url,
      originalUrl: url,
      headers: Object.fromEntries(
        Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
      ),
      query: init.query ?? Object.fromEntries(parsed.searchParams),
      body: init.body,
      app: { logger, ...app },
      logger,
    };
    const next: NextFunction = (err?: unknown) => {
      if (err === undefined || err === 'route' || err === 'router')
        return reject(new Error(`no route for ${method} ${url}`));
      error_middleware(err, req as unknown as Request, res as unknown as Response, () =>
        reject(err),
      );
    };
    router(req as unknown as Request, res as unknown as Response, next);
  });
}

export type { SinonStub };
