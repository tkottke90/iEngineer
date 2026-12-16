// The overlay list's pure helpers (Docs/Specs/stream-control-overlay-list.md).

/** The server's rule for an overlay slug (`SLUG_RE` in apps/server/src/entities/overlays/files.ts). */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const SLUG_MAX = 63;

/** Where OBS loads an overlay: `<origin>/o/<slug>/`. */
export const overlayUrl = (slug: string) => `${location.origin}/o/${slug}/`;

/** The server's size limits for an overlay. */
export const MAX_WIDTH = 7680;
export const MAX_HEIGHT = 4320;

/** A slug from a name: lowercase, accents dropped, anything else a single `-`, no `-` at either end, at most 63. */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

/** The first of `<slug>-copy`, `<slug>-copy-2`, … that no overlay uses; the base is shortened to stay within 63. */
export function freeCopySlug(slug: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '-copy' : `-copy-${n}`;
    const candidate = `${slug.slice(0, SLUG_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function sizeLabel(width: number | null, height: number | null): string {
  return width !== null && height !== null ? `${width} × ${height}` : 'Any size';
}

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 60 * 60],
  ['day', 24 * 60 * 60],
  ['week', 7 * 24 * 60 * 60],
  ['month', 30 * 24 * 60 * 60],
  ['year', 365 * 24 * 60 * 60],
];

/** When an overlay was last changed: `just now`, `5 minutes ago`, `yesterday`, … */
export function updatedLabel(at: number, now: number): string {
  const seconds = Math.round((now - at) / 1000);
  if (seconds < 60) return 'just now';
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  let size = 60;
  for (const [u, s] of STEPS) {
    if (seconds < s) break;
    unit = u;
    size = s;
  }
  return RELATIVE.format(-Math.floor(seconds / size), unit);
}

/** The overlay's entry template: always there, never renamed or deleted. */
export const ENTRY = 'index.njk';

// The server's file rules (apps/server/src/entities/overlays/files.ts: SEGMENT_RE, validatePath, KINDS).
const SEGMENT_RE = /^[A-Za-z0-9-][A-Za-z0-9._-]*$/;
const TEXT_KINDS = ['njk', 'html', 'css', 'js', 'mjs', 'json', 'svg', 'txt'];
const BINARY_KINDS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'woff2'];

export function extensionOf(path: string): string {
  return path.includes('.') ? (path.split('.').pop() ?? '').toLowerCase() : '';
}

/** Whether a file can be written in the editor (as opposed to uploaded). */
export function isTextKind(path: string): boolean {
  return TEXT_KINDS.includes(extensionOf(path));
}

/** Why a path would be refused, or null when the server would take it. `text` limits it to editable kinds. */
export function filePathProblem(path: string, text = false): string | null {
  if (!path) return 'Give the file a path';
  const segments = path.split('/');
  if (path.length > 200 || segments.some((s) => !SEGMENT_RE.test(s) || s === '..')) {
    return 'Use letters, digits, ".", "_" and "-"; a folder or file cannot start with "_" or "."';
  }
  const kinds = text ? TEXT_KINDS : [...TEXT_KINDS, ...BINARY_KINDS];
  if (!kinds.includes(extensionOf(path))) return `The file type must be one of ${kinds.map((k) => `.${k}`).join(', ')}`;
  return null;
}

/** What a new file starts with. */
export function starterContent(path: string): string {
  return extensionOf(path) === 'js' || extensionOf(path) === 'mjs'
    ? '// Runs in the overlay page. React to data with:\n// addEventListener("iengineer:update", (e) => { const data = e.detail; });\n'
    : '';
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
