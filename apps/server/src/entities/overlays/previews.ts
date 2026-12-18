// Ported from apps/hub-server/src/overlays/previews.ts (Docs/Specs/server-overlays-editor.md). The process-wide
// singleton became OverlayService.previews.
import { randomBytes } from 'node:crypto';
import { kindOf, validatePath } from './files.js';
import type { OverlayBundle, StyleBundle } from './store.js';
import { sourceFrom } from './render.js';
import type { ServedFile, ServedOverlay } from '../../handlers/overlays.js';

/**
 * Editor preview sessions (Docs/Specs/overlays.md §9): unsaved text buffers
 * layered over an overlay's saved files, served at /o/_preview/<id>/ so
 * relative URLs resolve exactly as they do at /o/<slug>/. A session may also
 * override the overlay's style with another style and its unsaved buffers
 * (the style editor's preview, Docs/Specs/overlay-styles.md §8). In memory
 * only, with a TTL and a size bound.
 */
export interface PreviewSession {
  id: string;
  /** The overlay's path. */
  path: string;
  buffers: Map<string, Buffer>;
  style?: { path: string; buffers: Map<string, Buffer> };
  expiresAt: number;
  seq: number;
  /** The editing user: the preview's live data is their session (Docs/Specs/concurrent-sessions.md §3). */
  userId: number | null;
}

export interface PreviewInput {
  /** The overlay to render. */
  /** The overlay's path. */
  path: string;
  /** Unsaved overlay files. */
  buffers: Record<string, string>;
  /** Render with this style and its unsaved files instead of the overlay's own style. */
  style?: { path: string; buffers: Record<string, string> };
  /** The editing user, whose live session the preview shows. */
  userId?: number | null;
}

export const PREVIEW_ID_RE = /^[a-f0-9]{16}$/;

/** Text buffers only: binary files are never edited in the browser. */
function textBuffers(buffers: Record<string, string>): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  for (const [path, text] of Object.entries(buffers)) {
    validatePath(path);
    if (!kindOf(path)?.text) continue;
    map.set(path, Buffer.from(text));
  }
  return map;
}

export class PreviewStore {
  private sessions = new Map<string, PreviewSession>();

  constructor(
    private readonly ttlMs = 10 * 60 * 1000,
    private readonly max = 50,
  ) {}

  /** Create a session, or replace the buffers of `id` if it is still alive. */
  put(input: PreviewInput, id?: string, now = Date.now()): PreviewSession {
    this.sweep(now);
    const buffers = textBuffers(input.buffers);
    const style = input.style
      ? { path: input.style.path, buffers: textBuffers(input.style.buffers) }
      : undefined;
    const existing = id && PREVIEW_ID_RE.test(id) ? this.sessions.get(id) : undefined;
    const session: PreviewSession =
      existing && existing.path === input.path
        ? {
            ...existing,
            buffers,
            style,
            userId: input.userId ?? null,
            expiresAt: now + this.ttlMs,
            seq: existing.seq + 1,
          }
        : {
            id: randomBytes(8).toString('hex'),
            path: input.path,
            buffers,
            style,
            userId: input.userId ?? null,
            expiresAt: now + this.ttlMs,
            seq: 1,
          };
    this.sessions.delete(session.id);
    this.sessions.set(session.id, session);
    while (this.sessions.size > this.max) this.sessions.delete(this.sessions.keys().next().value!);
    return session;
  }

  get(id: string, now = Date.now()): PreviewSession | undefined {
    const s = this.sessions.get(id);
    if (!s) return undefined;
    if (s.expiresAt <= now) {
      this.sessions.delete(id);
      return undefined;
    }
    return s;
  }

  get size(): number {
    return this.sessions.size;
  }

  private sweep(now: number): void {
    for (const [id, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(id);
  }
}

/** The style a preview renders with, by path: the override, else the overlay's own. */
export function effectiveStylePath(session: PreviewSession, bundle: OverlayBundle): string | null {
  return session.style?.path ?? bundle.meta.stylePath;
}

/** Saved files with unsaved buffers on top; buffers get a per-revision etag. */
function layered(
  buffers: Map<string, Buffer>,
  saved: Map<string, ServedFile> | undefined,
  seq: number,
): (path: string) => ServedFile | undefined {
  return (path) => {
    const buf = buffers.get(path);
    if (buf) {
      return {
        content: buf,
        contentType: kindOf(path)!.contentType,
        etag: `p${seq}-${buf.length}`,
      };
    }
    return saved?.get(path);
  };
}

/**
 * The preview's view of an overlay: buffers win over saved files. `style` is
 * the effective style's saved bundle (see effectiveStylePath).
 */
export function servedFromPreview(
  session: PreviewSession,
  bundle: OverlayBundle,
  style?: StyleBundle,
): ServedOverlay {
  const merged = new Map<string, { path: string; content: Buffer }>();
  for (const f of bundle.files.values()) merged.set(f.path, { path: f.path, content: f.content });
  for (const [path, content] of session.buffers) merged.set(path, { path, content });
  const base = `/o/_preview/${session.id}/`;
  const styleBuffers = session.style?.buffers ?? new Map<string, Buffer>();
  return {
    base,
    pollMs: bundle.meta.pollMs,
    live: bundle.meta.live,
    rev: '', // the editor reloads the frame itself
    source: sourceFrom(merged.values()),
    styleHref: style ? `${base}_style/style.css?v=${session.seq}` : null,
    file: layered(session.buffers, bundle.files, session.seq),
    styleFile: style ? layered(styleBuffers, style.files, session.seq) : () => undefined,
    userId: session.userId,
    ownerId: bundle.grants.ownerId,
  };
}
