// iEngineer overlay runtime (Docs/Specs/overlays.md §7). Served as
// /o/_runtime.js and loaded by every live overlay page as an ES module:
//
//   <script type="module" src="/o/_runtime.js?base=/o/<slug>/&poll=1000&data=/o/_data&rev=…">
//
// It polls the data feed, re-renders index.njk with the precompiled templates
// (window.nunjucksPrecompiled) and morphs the new <body> into the page so
// element identity and running CSS animations survive updates.
//
// Page scripts can react to data without depending on load order:
//   addEventListener('iengineer:update', (e) => { e.detail /* OverlayContext */ });
// or, once loaded: window.iengineer.on('update', fn) / .off / .data
//
// Attributes listed in data-iengineer-preserve="class style" on an element are
// left alone on updates, so page JS can own them (e.g. a rotating .active class).
import { registerFilters } from '/o/_filters.js';
import { Idiomorph } from '/o/_vendor/idiomorph.js';

const params = new URL(import.meta.url).searchParams;
const base = params.get('base') || './';
const pollMs = Math.max(250, Number(params.get('poll')) || 1000);
const dataUrl = params.get('data') || '/o/_data';
const rev = params.get('rev');
const chart = { sample: params.get('sample') === '1', load: params.get('load') || '' };
const MAX_BACKOFF_MS = 5000;
const REV_CHECK_MS = 5000;

const initialEl = document.getElementById('iengineer-data');
let data = initialEl ? JSON.parse(initialEl.textContent || 'null') : null;
let version = data && data.meta ? data.meta.dataVersion : null;
const listeners = new Set();

const env = registerFilters(
  new window.nunjucks.Environment(
    new window.nunjucks.PrecompiledLoader(window.nunjucksPrecompiled || {}),
    { autoescape: true },
  ),
);

function emit() {
  for (const fn of listeners) {
    try {
      fn(data);
    } catch (err) {
      console.error('[iengineer] update listener failed', err);
    }
  }
  window.dispatchEvent(new CustomEvent('iengineer:update', { detail: data }));
}

window.iengineer = {
  get data() {
    return data;
  },
  on(event, fn) {
    if (event !== 'update' || typeof fn !== 'function') return;
    listeners.add(fn);
    if (data) fn(data);
  },
  off(event, fn) {
    listeners.delete(fn);
  },
};

function setStale(on) {
  document.documentElement.toggleAttribute('data-iengineer-stale', Boolean(on));
}

const preserved = (node) =>
  node && node.getAttribute
    ? (node.getAttribute('data-iengineer-preserve') || '').split(/[\s,]+/)
    : [];
const isRuntimeNode = (node) =>
  node &&
  node.nodeName === 'SCRIPT' &&
  (node.id === 'iengineer-data' || /\/o\/_|_template\.js/.test(node.getAttribute('src') || ''));

function apply(next) {
  data = next;
  // Callback form: errors from included templates arrive here instead of
  // being thrown from Nunjucks' task queue.
  env.render('index.njk', { ...data, ie_chart: chart }, (err, html) => {
    if (err) {
      console.error('[iengineer] render failed', err);
      return;
    }
    morph(html);
  });
}

function morph(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  Idiomorph.morph(document.body, doc.body, {
    morphStyle: 'innerHTML',
    callbacks: {
      beforeAttributeUpdated: (attr, node) => !preserved(node).includes(attr),
      beforeNodeRemoved: (node) => !isRuntimeNode(node),
    },
  });
  setStale(data && data.meta && data.meta.stale);
  emit();
}

let delay = pollMs;
async function poll() {
  try {
    const sep = dataUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${dataUrl}${sep}since=${version ?? ''}`, { cache: 'no-store' });
    if (res.status === 200) {
      const body = await res.json();
      version = body.dataVersion;
      apply(body.data);
    } else if (res.status !== 204) {
      throw new Error(`HTTP ${res.status}`);
    }
    delay = pollMs;
  } catch {
    setStale(true);
    delay = Math.min(MAX_BACKOFF_MS, delay * 2);
  }
  setTimeout(poll, delay);
}

// Saved template/CSS/JS changes need the new files: reload when the overlay's
// content version moves on.
async function checkRev() {
  try {
    const res = await fetch(`${base}_version`, { cache: 'no-store' });
    if (res.ok) {
      const body = await res.json();
      if (rev && body.rev && body.rev !== rev) {
        location.reload();
        return;
      }
    }
  } catch {
    // Hub unreachable: the poller already marks the page stale.
  }
  setTimeout(checkRev, REV_CHECK_MS);
}

setStale(data && data.meta && data.meta.stale);
if (data) emit();
setTimeout(poll, pollMs);
if (rev) setTimeout(checkRev, REV_CHECK_MS);
