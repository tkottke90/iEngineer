import { z, ZodError } from 'zod';
import type { Request, Response, NextFunction } from 'express';
import { BadRequestError } from '../errors/http.js';

export function ZodBodyValidator(schema: z.ZodObject) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (err) {
      let message = 'Validation Failed';
      let details: z.core.$ZodIssue[] | Record<string, never> = {};

      if (err instanceof ZodError) {
        message = `Validation failed: ${err.issues.length} errors detected in body`;
        details = err.issues;
      }

      const badReqError = new BadRequestError(message);
      badReqError.metadata = details as unknown as Record<string, unknown>;

      next(badReqError);
    }
  };
}

export function ZodQueryValidator(schema: z.ZodObject) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      // Express 5 exposes req.query as a getter-only property, so redefine it
      Object.defineProperty(req, 'query', {
        value: schema.parse(req.query),
        writable: true,
        configurable: true,
        enumerable: true,
      });
      next();
    } catch (err) {
      let message = 'Query Format Error';
      let details: z.core.$ZodIssue[] | Record<string, never> = {};

      if (err instanceof ZodError) {
        message = `Validation failed: ${err.issues.length} errors detected in query params`;
        details = err.issues;
      }

      const badReqError = new BadRequestError(message);
      badReqError.metadata = details as unknown as Record<string, unknown>;

      next(badReqError);
    }
  };
}

export function ZodParamValidator(schema: z.ZodObject) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      req.params = schema.parse(req.params) as Request['params'];
      next();
    } catch (err) {
      let message = 'Query Format Error';
      let details: z.core.$ZodIssue[] | Record<string, never> = {};

      if (err instanceof ZodError) {
        message = `Validation failed: ${err.issues.length} errors detected in url params`;
        details = err.issues;
      }

      const badReqError = new BadRequestError(message);
      badReqError.metadata = details as unknown as Record<string, unknown>;

      next(badReqError);
    }
  };
}

export function ZodIdValidator(idField = 'id') {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z.coerce.number().int().parse(req.params[idField]);
      (req.params as Record<string, unknown>)[idField] = parsed;
      next();
    } catch (err) {
      let message = 'Query Format Error';
      let details: z.core.$ZodIssue[] | Record<string, never> = {};

      if (err instanceof ZodError) {
        message = `Invalid ${idField}: ${err.issues.map((i) => i.message).join(', ')}`;
        details = err.issues;
      }

      const badReqError = new BadRequestError(message);
      badReqError.metadata = details as unknown as Record<string, unknown>;

      next(badReqError);
    }
  };
}
