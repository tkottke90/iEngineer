// Ported from apps/hub-server/src/overlays/files.ts (Docs/Specs/server-overlays-serving.md).
import { createHash } from 'node:crypto';
import { HTTPError } from '../../errors/http.js';

/**
 * Overlay naming, file types and limits (Docs/Specs/overlays.md §8). Slugs and
 * path segments may not start with `_` or `.`: system routes under `/o/` use a
 * leading `_`, so the two can never collide.
 */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SEGMENT_RE = /^[A-Za-z0-9-][A-Za-z0-9._-]*$/;

export const ENTRY_TEMPLATE = 'index.njk';
/** A style's entry stylesheet: the only file injected into overlays. */
export const STYLE_ENTRY = 'style.css';
/** Styles reuse the per-overlay file and byte limits. */
export const LIMITS = {
  textBytes: 1024 * 1024,
  binaryBytes: 5 * 1024 * 1024,
  overlayBytes: 25 * 1024 * 1024,
  filesPerOverlay: 200,
  overlays: 100,
  styles: 50,
} as const;

export interface FileKind {
  contentType: string;
  text: boolean;
  template?: boolean;
}

const KINDS: Record<string, FileKind> = {
  njk: { contentType: 'text/x-nunjucks; charset=utf-8', text: true, template: true },
  html: { contentType: 'text/html; charset=utf-8', text: true },
  css: { contentType: 'text/css; charset=utf-8', text: true },
  js: { contentType: 'text/javascript; charset=utf-8', text: true },
  mjs: { contentType: 'text/javascript; charset=utf-8', text: true },
  json: { contentType: 'application/json; charset=utf-8', text: true },
  svg: { contentType: 'image/svg+xml; charset=utf-8', text: true },
  txt: { contentType: 'text/plain; charset=utf-8', text: true },
  png: { contentType: 'image/png', text: false },
  jpg: { contentType: 'image/jpeg', text: false },
  jpeg: { contentType: 'image/jpeg', text: false },
  gif: { contentType: 'image/gif', text: false },
  webp: { contentType: 'image/webp', text: false },
  woff2: { contentType: 'font/woff2', text: false },
};

/** Every file type an overlay may hold. */
export const OVERLAY_KINDS: readonly string[] = Object.keys(KINDS);
/** Styles hold CSS and the assets it references: no templates or scripts. */
export const STYLE_KINDS: readonly string[] = [
  'css',
  'svg',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'woff2',
];

export type OverlayErrorCode =
  | 'invalid'
  | 'not_found'
  | 'exists'
  | 'conflict'
  | 'limit'
  | 'in_use'
  | 'forbidden'
  | 'unavailable';

const STATUS: Record<OverlayErrorCode, number> = {
  invalid: 400,
  not_found: 404,
  exists: 409,
  conflict: 409,
  in_use: 409,
  forbidden: 403,
  limit: 413,
  unavailable: 503,
};

/**
 * An HTTPError on the server (Docs/Specs/server-overlays-editor.md): its status follows its code, and `code` plus any
 * details reach the client as `details` through error_middleware. Its message is shown even on a 503.
 */
export class OverlayError extends HTTPError {
  override readonly expose = true;
  constructor(
    readonly code: OverlayErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message, STATUS[code]);
    this.name = 'OverlayError';
    this.metadata = { code, ...details };
  }
}

/** The answer for an overlay or style that does not exist, or that the caller has no access to: the same either way. */
export function notFound(kind: 'overlay' | 'style', slug: string): OverlayError {
  return new OverlayError(
    'not_found',
    `${kind === 'overlay' ? 'Overlay' : 'Style'} "${slug}" not found`,
  );
}

/**
 * Name-based check: after a dev-server module reload, long-lived objects (the
 * store, the renderer) throw errors from the previous module instance, so
 * `instanceof` against the freshly loaded class would miss them.
 */
export function isOverlayError(err: unknown): err is OverlayError {
  return (
    err instanceof Error &&
    err.name === 'OverlayError' &&
    typeof (err as { code?: unknown }).code === 'string'
  );
}

export function validateSlug(slug: string): string {
  if (!SLUG_RE.test(slug)) {
    throw new OverlayError(
      'invalid',
      'Slug must be lowercase letters, digits and hyphens (max 63), starting with a letter or digit',
    );
  }
  return slug;
}

export function validatePath(path: string): string {
  const segments = path.split('/');
  if (path.length > 200 || segments.some((s) => !SEGMENT_RE.test(s) || s === '..')) {
    throw new OverlayError(
      'invalid',
      `Invalid file path "${path}": use letters, digits, ".", "_" and "-"; segments cannot start with "_" or "."`,
    );
  }
  return path;
}

export function kindOf(path: string): FileKind | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return path.includes('.') ? (KINDS[ext] ?? null) : null;
}

export function isTemplate(path: string): boolean {
  return kindOf(path)?.template === true;
}

/** Magic-byte check so a binary upload is what its extension claims. */
export function sniffMatches(path: string, content: Buffer): boolean {
  const ext = path.split('.').pop()?.toLowerCase();
  const starts = (...bytes: number[]) => bytes.every((b, i) => content[i] === b);
  switch (ext) {
    case 'png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case 'jpg':
    case 'jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'gif':
      return starts(0x47, 0x49, 0x46, 0x38);
    case 'webp':
      return starts(0x52, 0x49, 0x46, 0x46) && content.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'woff2':
      return content.subarray(0, 4).toString('ascii') === 'wOF2';
    default:
      return true;
  }
}

/** Validate a file write against the allowed extensions; returns its kind. */
export function validateFile(
  path: string,
  content: Buffer,
  allowed: readonly string[] = OVERLAY_KINDS,
): FileKind {
  validatePath(path);
  const ext = path.includes('.') ? (path.split('.').pop()?.toLowerCase() ?? '') : '';
  const kind = allowed.includes(ext) ? kindOf(path) : null;
  if (!kind) {
    throw new OverlayError(
      'invalid',
      `Unsupported file type for "${path}" (allowed: ${allowed.join(', ')})`,
    );
  }
  const max = kind.text ? LIMITS.textBytes : LIMITS.binaryBytes;
  if (content.length > max) {
    throw new OverlayError('limit', `"${path}" is larger than ${max / 1024 / 1024} MB`);
  }
  if (!kind.text && !sniffMatches(path, content)) {
    throw new OverlayError(
      'invalid',
      `"${path}" does not look like a .${path.split('.').pop()} file`,
    );
  }
  return kind;
}

export function etagOf(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 32);
}

export const STARTER_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>{{ session.trackName | default("Overlay") }}</title>
  <link rel="stylesheet" href="./style.css">
</head>
<body>
  {% if player %}
  <div class="tag">
    <span class="name">{{ player.name | initials }}</span>
    <span class="stat">iR {{ player.iRating | default("—") }} · {{ player.license | default("—") }}</span>
  </div>
  {% else %}
  <div class="tag">Waiting for a session…</div>
  {% endif %}
</body>
</html>
`;

export const STARTER_STYLE_CSS = `/* Shared style: injected before each overlay's own CSS, so overlays can override it.
   Relative url()s resolve inside this style, e.g. url(./fonts/brand.woff2). */
:root { --tag-bg: rgba(13, 15, 18, 0.85); --tag-fg: #f2f1ed; }
html, body { margin: 0; background: transparent; font-family: system-ui, sans-serif; }
`;

export const STARTER_CSS = `html, body { margin: 0; background: transparent; font-family: system-ui, sans-serif; }
.tag { display: inline-flex; gap: 12px; padding: 8px 14px; background: rgba(13, 15, 18, 0.85); color: #f2f1ed; border-radius: 6px; }
.name { font-weight: 700; }
`;
