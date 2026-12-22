import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Router, type RequestHandler } from 'express';
import type { ClientDownloads } from '@iracing-engineer/types';
import {
  ASSET_KINDS,
  isClientReleaseUnavailable,
  type ClientRelease,
  type ReleaseAsset,
} from '../entities/client-release.js';
import { HTTPError } from '../errors/http.js';

// The Windows client's installers, streamed from the GitHub Release of the server's version
// (Docs/Specs/client-download.md §2).

export type ClientDownloadErrorCode = 'unknown_kind' | 'not_published' | 'upstream_unavailable';

const STATUS: Record<ClientDownloadErrorCode, number> = {
  unknown_kind: 404,
  not_published: 404,
  upstream_unavailable: 502,
};

export class ClientDownloadError extends HTTPError {
  override readonly expose = true;

  constructor(
    readonly code: ClientDownloadErrorCode,
    message: string,
  ) {
    super(message, STATUS[code]);
    this.name = 'ClientDownloadError';
    this.metadata = { code };
  }
}

const unavailable = () =>
  new ClientDownloadError('upstream_unavailable', 'GitHub could not be reached for the installers');

export interface ClientDownloadsRouterDeps {
  requireUser: RequestHandler;
  release: ClientRelease;
  fetch: typeof globalThis.fetch;
  /** The server's version, which the browser is told the installers are. */
  version: string;
}

/** `/api/v1/downloads`, signed-in users only. */
export function createClientDownloadsRouter({
  requireUser,
  release,
  fetch,
  version,
}: ClientDownloadsRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  const assets = async (): Promise<ReleaseAsset[]> => {
    try {
      return await release.get();
    } catch (err) {
      throw isClientReleaseUnavailable(err) ? unavailable() : err;
    }
  };

  router.get('/', async (_req, res) => {
    const files = (await assets()).map(({ kind, name, size }) => ({ kind, name, size }));
    const body: ClientDownloads = { version, files };
    res.json(body);
  });

  router.get('/:kind', async (req, res) => {
    const kind = ASSET_KINDS.find((k) => k.kind === req.params.kind);
    if (!kind) {
      throw new ClientDownloadError(
        'unknown_kind',
        `There is no installer called ${req.params.kind}`,
      );
    }
    const asset = (await assets()).find((a) => a.kind === kind.kind);
    if (!asset) {
      throw new ClientDownloadError(
        'not_published',
        `Version ${version} has no ${kind.kind} installer yet`,
      );
    }

    // A cancelled download stops the GitHub transfer too.
    const controller = new AbortController();
    res.on('close', () => controller.abort());

    let upstream: Response;
    try {
      upstream = await fetch(asset.url, { redirect: 'follow', signal: controller.signal });
    } catch {
      throw unavailable();
    }
    if (!upstream.ok || !upstream.body) throw unavailable();

    // GitHub labels every asset application/zip.
    res.set('Content-Type', kind.contentType);
    const length = upstream.headers.get('content-length');
    if (length) res.set('Content-Length', length);
    res.set('Content-Disposition', `attachment; filename="${asset.name}"`);
    res.set('Cache-Control', 'private');

    // Once bytes have gone there is no error response to send: pipeline destroys the response, and the browser marks
    // the download failed.
    try {
      await pipeline(Readable.fromWeb(upstream.body as unknown as WebReadableStream), res);
    } catch (err) {
      if (controller.signal.aborted) return;
      (req.logger ?? req.app.logger).warn(`${req.method} ${req.originalUrl} cut short`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return router;
}
