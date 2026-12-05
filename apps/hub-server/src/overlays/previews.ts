import { randomBytes } from 'node:crypto';
import { kindOf, validatePath } from './files.js';
import type { OverlayBundle } from './store.js';
import { sourceFrom } from './render.js';
import type { ServedOverlay } from './routes.js';

/**
 * Editor preview sessions (Docs/Specs/overlays.md §9): unsaved text buffers
 * layered over an overlay's saved files, served at /o/_preview/<id>/ so
 * relative URLs resolve exactly as they do at /o/<slug>/. In memory only,
 * with a TTL and a size bound.
 */
export interface PreviewSession {
  id: string;
  slug: string;
  buffers: Map<string, Buffer>;
  expiresAt: number;
  seq: number;
}

export const PREVIEW_ID_RE = /^[a-f0-9]{16}$/;

export class PreviewStore {
  private sessions = new Map<string, PreviewSession>();

  constructor(
    private readonly ttlMs = 10 * 60 * 1000,
    private readonly max = 50,
  ) {}

  /** Create a session, or replace the buffers of `id` if it is still alive. */
  put(
    slug: string,
    buffers: Record<string, string>,
    id?: string,
    now = Date.now(),
  ): PreviewSession {
    this.sweep(now);
    const map = new Map<string, Buffer>();
    for (const [path, text] of Object.entries(buffers)) {
      validatePath(path);
      if (!kindOf(path)?.text) continue; // only text files are edited in the browser
      map.set(path, Buffer.from(text));
    }
    const existing = id && PREVIEW_ID_RE.test(id) ? this.sessions.get(id) : undefined;
    const session: PreviewSession =
      existing && existing.slug === slug
        ? { ...existing, buffers: map, expiresAt: now + this.ttlMs, seq: existing.seq + 1 }
        : {
            id: randomBytes(8).toString('hex'),
            slug,
            buffers: map,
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

/** The preview's view of an overlay: buffers win over saved files. */
export function servedFromPreview(session: PreviewSession, bundle: OverlayBundle): ServedOverlay {
  const merged = new Map<string, { path: string; content: Buffer }>();
  for (const f of bundle.files.values()) merged.set(f.path, { path: f.path, content: f.content });
  for (const [path, content] of session.buffers) merged.set(path, { path, content });
  return {
    base: `/o/_preview/${session.id}/`,
    pollMs: bundle.meta.pollMs,
    live: bundle.meta.live,
    rev: '', // the editor reloads the frame itself
    source: sourceFrom(merged.values()),
    file: (path) => {
      const buf = session.buffers.get(path);
      if (buf) {
        return {
          content: buf,
          contentType: kindOf(path)!.contentType,
          etag: `p${session.seq}-${buf.length}`,
        };
      }
      return bundle.files.get(path);
    },
  };
}

const KEY = Symbol.for('iracing-engineer.overlay-previews');
type G = typeof globalThis & { [KEY]?: PreviewStore };

/** Process-wide preview store (shared by editor actions and /o/ routes). */
export function getPreviewStore(): PreviewStore {
  const g = globalThis as G;
  if (!g[KEY]) g[KEY] = new PreviewStore();
  return g[KEY]!;
}
