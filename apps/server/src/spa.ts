import type { RequestHandler } from 'express';
import path from 'node:path';

/**
 * What the frontend's router owns: every path except the API, the socket, the overlays and the agent endpoint. The frontend's own
 * `CLIENT_ROUTES` (apps/frontend/src/app.tsx) draws the same line for the client.
 */
export const CLIENT_ROUTES = /^\/(?!(?:api|ws|o|mcp)(?:\/|$))/;

/**
 * The built frontend's entry for a deep link (`/race-control`, `/data-explorer/metrics/3`): the page is the same file,
 * and the client routes from the address. Only GET and HEAD, so a stray POST keeps its 404. A path with a file
 * extension that `express.static` did not find is a missing asset, not a page.
 */
export function spaFallback(publicDir: string): RequestHandler {
  const entry = path.join(publicDir, 'index.html');
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !CLIENT_ROUTES.test(req.path)) {
      return next();
    }
    if (/\.[a-z0-9]+$/i.test(req.path)) return next();
    res.sendFile(entry, (err) => err && next(err));
  };
}
