// Overlay template filters (Docs/Specs/overlays.md §5.3). Dependency-free ES
// module: the hub imports it for server rendering and serves the same file to
// browsers as /o/_filters.js, so both sides format identically.
// Display helpers only — enum translation is out of scope.

const DASH = '—';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 92.345 → "1:32.345"; 59.9 → "0:59.900". */
export function laptime(v) {
  if (!isNum(v) || v <= 0) return DASH;
  const m = Math.floor(v / 60);
  const s = v - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Seconds → "1:02:05" or "2:05". */
export function duration(v) {
  if (!isNum(v) || v < 0) return DASH;
  const t = Math.floor(v);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Seconds → "01:02:05"; hours always shown, at least two digits ("100:00:00" past 99). */
export function hms(v) {
  if (!isNum(v) || v < 0) return DASH;
  const t = Math.floor(v);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(t / 3600))}:${pad(Math.floor((t % 3600) / 60))}:${pad(t % 60)}`;
}

/** 1.234 → "+1.2"; 0 → "+0.0". */
export function gap(v, digits = 1) {
  return isNum(v) ? `+${Math.abs(v).toFixed(digits)}` : DASH;
}

/** 3.4123 → "3.41" (digits default 2). */
export function fixed(v, digits = 2) {
  return isNum(v) ? v.toFixed(digits) : DASH;
}

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
export function ordinal(v) {
  if (!isNum(v) || v <= 0) return DASH;
  const n = Math.trunc(v);
  const mod100 = n % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/** 1 → "P1". */
export function pos(v) {
  return isNum(v) && v > 0 ? `P${Math.trunc(v)}` : DASH;
}

/** "Jane Driver" → "J. Driver"; "Cher" → "Cher". */
export function initials(v) {
  if (typeof v !== 'string' || !v.trim()) return DASH;
  const parts = v.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  const last = parts.pop();
  return `${parts.map((p) => `${p[0]}.`).join(' ')} ${last}`;
}

export const FILTERS = { laptime, duration, hms, gap, fixed, ordinal, pos, initials };

// Chart functions (Docs/Specs/overlay-charts.md). They only write an <img> for the server's chart route to fill, so
// the browser draws nothing. The `src` is relative: it resolves inside the overlay's keyed or preview URL.

/**
 * `page` is `{ sample, load }`: whether the page shows sample data, and a token of this page load. The same token
 * gives the same URL, so a live update leaves the drawn chart alone and only a reload fetches it again.
 */
function chartImg(kind, args, page) {
  const q = new URLSearchParams();
  q.set('metric', String(args.metric ?? ''));
  if (kind !== 'stint') q.set('who', [args.who ?? []].flat().join(','));
  if (args.last) q.set('last', String(args.last));
  if (args.legend) q.set('legend', String(args.legend));
  if (args.width) q.set('w', String(args.width));
  if (args.height) q.set('h', String(args.height));
  if (args.title) q.set('title', String(args.title));
  if (page?.sample) q.set('source', 'sample');
  if (page?.load) q.set('t', page.load);
  const size = ['width', 'height']
    .map((name) => (Number(args[name]) > 0 ? ` ${name}="${Math.round(Number(args[name]))}"` : ''))
    .join('');
  const src = `_chart/${kind}.svg?${q}`.replace(/&/g, '&amp;');
  return `<img class="ie-chart" alt=""${size} src="${src}">`;
}

export const CHARTS = { compare_chart: 'compare', stint_chart: 'stint', line_chart: 'line' };

/** Register every filter and chart function on a Nunjucks environment (server or browser). */
export function registerFilters(env) {
  for (const [name, fn] of Object.entries(FILTERS)) env.addFilter(name, fn);
  for (const [name, kind] of Object.entries(CHARTS)) {
    // Nunjucks calls a global with the template's context as `this`.
    env.addGlobal(name, function (args = {}) {
      return env.getFilter('safe')(chartImg(kind, args, this.ctx.ie_chart));
    });
  }
  return env;
}
