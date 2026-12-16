// The overlay list's pure helpers (Docs/Specs/stream-control-overlay-list.md).

/** The server's rule for an overlay slug (`SLUG_RE` in apps/server/src/entities/overlays/files.ts). */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const SLUG_MAX = 63;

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
