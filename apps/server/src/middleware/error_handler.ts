import type { ErrorRequestHandler } from 'express';
import { BaseError } from '@tkottke90/js-errors';

/**
 * Responds to any error passed to `next()` or thrown from a handler. The response status is the error's `statusCode`
 * when it is an HTTP error status (4xx/5xx), else 500. A 4xx sends the error's message and metadata to the client; a
 * 5xx sends a generic message, and the details stay in the log.
 */
export const error_middleware: ErrorRequestHandler = (err, req, res, next) => {
  // Express can only hand the response back to its default handler once streaming has started.
  if (res.headersSent) return next(err);

  // fromCatch throws on non-object values (`next('oops')`), despite its docs.
  const error = BaseError.fromCatch(typeof err === 'object' && err !== null ? err : new Error(String(err)));
  const status = statusOf(error);
  // The request logger is only mounted on /api, so errors from app-level middleware (auth, static) fall back to the app's.
  const logger = req.logger ?? req.app.logger;

  if (status >= 500) {
    logger.error(`${req.method} ${req.originalUrl} failed`, { status, error: error.toJSON() });
    res.status(status).json({ message: 'Internal server error' });
    return;
  }

  logger.warn(`${req.method} ${req.originalUrl} rejected`, { status, error: error.toString() });

  const { statusCode: _statusCode, ...details } = error.metadata;
  res.status(status).json({ message: error.message, details });
};

/**
 * The status an error asks for. `HTTPError` subclasses carry `statusCode` as a property; fromCatch copies a foreign
 * error's own `statusCode` (body-parser sets one on malformed JSON) into `metadata`.
 */
function statusOf(error: BaseError): number {
  const candidate = (error as { statusCode?: unknown }).statusCode ?? error.metadata.statusCode;

  return Number.isInteger(candidate) && (candidate as number) >= 400 && (candidate as number) <= 599
    ? (candidate as number)
    : 500;
}
