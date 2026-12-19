import { uploadName } from '@iracing-engineer/types';
import multer from 'multer';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { LIMITS, OverlayError, isOverlayError } from '../entities/overlays/files.js';
import type { OverlayStore } from '../entities/overlays/store.js';

// The hub's upload endpoints (`uploadInto` in apps/hub-server/src/api.ts) on Express, through multer
// (Docs/Specs/server-overlays-editor.md).

/** A request larger than this is refused before parsing, so memory stays bounded: just over one overlay's limit. */
export const MAX_UPLOAD_BYTES = LIMITS.overlayBytes + 1024 * 1024;

export type SaveUpload = (
  store: OverlayStore,
  item: string,
  path: string,
  content: Buffer,
) => Promise<{ path: string; size: number; etag: string }>;

/**
 * Parses the `file` fields (repeatable) and `dir` of a multipart body into `req.files` and `req.body`, in memory. File
 * names are decoded as UTF-8 (busboy's default is latin1). Multer's limit errors become `413 limit`; any other parse
 * error is `400 invalid`.
 */
export function createUploadMiddleware(): RequestHandler {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LIMITS.binaryBytes, files: LIMITS.filesPerOverlay },
    defParamCharset: 'utf8',
  }).array('file');

  return (req, res, next) => {
    parse(req, res, (err?: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        const limit = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT';
        return next(new OverlayError(limit ? 'limit' : 'invalid', err.message));
      }
      next(new OverlayError('invalid', err instanceof Error ? err.message : String(err)));
    });
  };
}

/**
 * The upload route's handlers: the store guard and the size cap (before reading the body), the injected parser, then
 * each file saved in turn. Uploads overwrite, with no etag guard. A failure partway answers at its code's status with
 * the files already saved in `details.saved`.
 */
export function uploadHandlers(upload: RequestHandler, save: SaveUpload): RequestHandler[] {
  const guard = (req: Request, _res: Response, next: NextFunction) => {
    req.app.overlays.requireStore();
    const length = Number(req.headers['content-length']);
    if (Number.isFinite(length) && length > MAX_UPLOAD_BYTES) {
      throw new OverlayError(
        'limit',
        `An upload can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`,
      );
    }
    next();
  };

  const saveAll = async (req: Request, res: Response) => {
    const store = req.app.overlays.requireStore();
    const item = itemPath(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dir = typeof body.dir === 'string' ? body.dir.replace(/^\/+|\/+$/g, '') : '';
    const files = Array.isArray(req.files) ? req.files : [];
    if (files.length === 0) throw new OverlayError('invalid', 'No files in the "file" field');

    const saved: Array<{ path: string; size: number; etag: string }> = [];
    for (const f of files) {
      // The browser renames before uploading; another client's file name is made safe the same way.
      const name = uploadName(f.originalname);
      const path = dir ? `${dir}/${name}` : name;
      try {
        const file = await save(store, item, path, f.buffer);
        saved.push({ path: file.path, size: file.size, etag: file.etag });
      } catch (err) {
        if (isOverlayError(err)) throw new OverlayError(err.code, err.message, { saved });
        throw err;
      }
    }
    res.json({ saved });
  };

  return [guard, upload, saveAll];
}

/** The overlay's or style's path from an editor route's `:owner/:slug` (Docs/Specs/overlay-public-urls.md). */
export function itemPath(req: Request): string {
  return `${String(req.params.owner)}/${String(req.params.slug)}`;
}
