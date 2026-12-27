// Ported from apps/hub-server/src/overlays/render.ts (Docs/Specs/server-overlays-serving.md).
import nunjucks from 'nunjucks';
import { createHash } from 'node:crypto';
import type { OverlayContext, RenderErrorInfo } from '@iracing-engineer/types';
import { createEnvironment, parseNunjucksError, remember } from './environment.js';
import { ENTRY_TEMPLATE, isTemplate } from './files.js';
import { renderProcess, type RenderProcess } from './render-process-host.js';

// Shared with the frontend's overlay editor.
export type { RenderErrorInfo };
export { parseNunjucksError };

/** The files a render reads: a stored overlay, or a preview layered on one. */
export interface RenderSource {
  /** Cache key; changes whenever any template changes. */
  key: string;
  templates: Map<string, string>;
}

export class OverlayRenderError extends Error {
  constructor(readonly info: RenderErrorInfo) {
    super(info.message);
    this.name = 'OverlayRenderError';
  }
}

/** Name-based check (see isOverlayError in files.ts for why). */
export function isRenderError(err: unknown): err is OverlayRenderError {
  return (
    err instanceof Error &&
    err.name === 'OverlayRenderError' &&
    typeof (err as { info?: unknown }).info === 'object'
  );
}

export interface InjectOptions {
  /** Base URL of the overlay, ending in `/` (e.g. `/o/driver-tag/`). */
  base: string;
  pollMs: number;
  /** Data feed URL, e.g. `/o/_data` or `/o/_data?source=sample`. */
  dataUrl: string;
  /** Content version of the overlay's files; the runtime reloads when it changes. */
  rev?: string;
  /** What chart URLs carry, so a re-render in the browser writes the same ones. */
  chart?: ChartPage;
}

/** Read by the chart functions (browser/filters.js). */
export interface ChartPage {
  sample: boolean;
  load: string;
}

export interface RenderOptions {
  /** Inject the live-update runtime (live overlays only). */
  runtime?: InjectOptions;
  /** Link the attached shared style's entry stylesheet. */
  styleHref?: string | null;
  chart?: ChartPage;
}

/** Build a RenderSource from file contents (only `*.njk` are templates). */
export function sourceFrom(
  files: Iterable<{ path: string; content: Buffer | string }>,
): RenderSource {
  const templates = new Map<string, string>();
  const hash = createHash('sha256');
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    if (!isTemplate(f.path)) continue;
    const text = typeof f.content === 'string' ? f.content : f.content.toString('utf8');
    templates.set(f.path, text);
    hash.update(f.path).update('\0').update(text).update('\0');
  }
  return { key: hash.digest('hex').slice(0, 24), templates };
}

/**
 * Renders overlay templates and precompiles them for the browser runtime. Templates are users' text: `sandbox.ts` keeps
 * them to the plain-data context, and rendering runs in a child process with a time and memory limit
 * (`render-process-host.ts`). Precompiling runs none of the template, so it stays here, cached by the source key.
 */
export class OverlayRenderer {
  private precompiled = new Map<string, string>();

  constructor(private readonly child: RenderProcess = renderProcess) {}

  /** Render the entry template. */
  async render(
    source: RenderSource,
    context: OverlayContext,
    opts: RenderOptions = {},
  ): Promise<string> {
    if (!source.templates.has(ENTRY_TEMPLATE)) {
      throw new OverlayRenderError({
        message: `${ENTRY_TEMPLATE} is missing`,
        file: ENTRY_TEMPLATE,
        line: null,
        column: null,
      });
    }
    const reply = await this.child.run({
      source,
      context: { ...context, ie_chart: opts.chart },
    });
    if ('error' in reply) throw new OverlayRenderError(reply.error);
    let out = reply.html;
    if (opts.styleHref) out = injectStyle(out, opts.styleHref);
    if (opts.runtime) out = injectRuntime(out, context, opts.runtime);
    return out;
  }

  /** Browser JS registering every template in `window.nunjucksPrecompiled`. */
  precompile(source: RenderSource): string {
    const hit = this.precompiled.get(source.key);
    if (hit) return hit;
    const env = createEnvironment(source.templates);
    let out = '';
    try {
      for (const [name, src] of source.templates) {
        out += nunjucks.precompileString(src, { name, env });
      }
    } catch (err) {
      throw new OverlayRenderError(parseNunjucksError(err));
    }
    remember(this.precompiled, source.key, out);
    return out;
  }
}

/** JSON safe to place inside a <script> element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * Link a shared style ahead of the overlay's own CSS, so the overlay can
 * override it: after `<head>`, else after `<html>`, else after the doctype,
 * else at the start. Never before the doctype, which would force quirks mode.
 */
export function injectStyle(html: string, href: string): string {
  const tag = `<link rel="stylesheet" href="${attr(href)}" data-iengineer-style>`;
  const after = (re: RegExp) => {
    const m = re.exec(html);
    return m ? m.index + m[0].length : -1;
  };
  let i = after(/<head(?:\s[^>]*)?>/i);
  if (i === -1) i = after(/<html(?:\s[^>]*)?>/i);
  if (i === -1) i = after(/<!doctype[^>]*>/i);
  if (i === -1) i = 0;
  return `${html.slice(0, i)}${tag}${html.slice(i)}`;
}

/**
 * Add the live-update runtime before `</body>` (or at the end): initial data,
 * the Nunjucks slim runtime, the precompiled templates and the runtime module.
 */
export function injectRuntime(html: string, context: OverlayContext, o: InjectOptions): string {
  const params = new URLSearchParams({ base: o.base, poll: String(o.pollMs), data: o.dataUrl });
  if (o.rev) params.set('rev', o.rev);
  if (o.chart) params.set('load', o.chart.load);
  if (o.chart?.sample) params.set('sample', '1');
  const tags = [
    `<script type="application/json" id="iengineer-data">${scriptJson(context)}</script>`,
    `<script src="/o/_vendor/nunjucks-slim.min.js"></script>`,
    `<script src="${attr(o.base)}_template.js"></script>`,
    `<script type="module" src="/o/_runtime.js?${attr(params.toString())}"></script>`,
  ].join('\n');
  const idx = html.toLowerCase().lastIndexOf('</body>');
  return idx === -1 ? `${html}\n${tags}\n` : `${html.slice(0, idx)}${tags}\n${html.slice(idx)}`;
}
