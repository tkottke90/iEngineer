// Ported from apps/hub-server/src/overlays/render.ts (Docs/Specs/server-overlays-serving.md).
import nunjucks from 'nunjucks';
import { createHash } from 'node:crypto';
import type { OverlayContext, RenderErrorInfo } from '@iracing-engineer/types';
import { registerFilters } from './browser/filters.js';
import { ENTRY_TEMPLATE, isTemplate } from './files.js';
import { hardenEnvironment } from './sandbox.js';

// Shared with the frontend's overlay editor.
export type { RenderErrorInfo };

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
 * Parse Nunjucks error text. Errors nest per include, e.g.
 * "(index.njk)\n  Template render error: (p.njk) [Line 2, Column 7]\n  unexpected token: }";
 * the innermost file/position is where the problem is. Not every error has a
 * position (e.g. an unknown filter only names the file).
 */
export function parseNunjucksError(err: unknown): RenderErrorInfo {
  const raw = err instanceof Error ? err.message : String(err);
  const marks = [...raw.matchAll(/\(([^()\n]+)\)(?:\s*\[Line (\d+), Column (\d+)\])?/g)];
  const last = marks.at(-1);
  const tail = last ? raw.slice(last.index! + last[0].length) : raw;
  const message = tail
    .split('\n')
    .map((l) => l.trim().replace(/^(Template render error:|Error:)\s*/, ''))
    .filter(Boolean)
    .join(' ');
  return {
    message: message || raw.trim(),
    file: last?.[1] ?? null,
    line: last?.[2] ? Number(last[2]) : null,
    column: last?.[3] ? Number(last[3]) : null,
  };
}

/**
 * Renders overlay templates on the server and precompiles them for the
 * browser runtime. Environments and precompiled output are cached by the
 * source key, so repeated renders of an unchanged overlay don't recompile.
 * Autoescape on. Templates are users' text: `sandbox.ts` keeps them to the plain-data context.
 */
export class OverlayRenderer {
  private envs = new Map<string, nunjucks.Environment>();
  private precompiled = new Map<string, string>();
  private static readonly MAX_CACHE = 64;

  /**
   * Render the entry template. Uses Nunjucks' callback API: with the sync
   * form, errors in included templates are thrown from Nunjucks' internal
   * task queue and would crash the process.
   */
  render(source: RenderSource, context: OverlayContext, opts: RenderOptions = {}): Promise<string> {
    if (!source.templates.has(ENTRY_TEMPLATE)) {
      return Promise.reject(
        new OverlayRenderError({
          message: `${ENTRY_TEMPLATE} is missing`,
          file: ENTRY_TEMPLATE,
          line: null,
          column: null,
        }),
      );
    }
    return new Promise((resolve, reject) => {
      try {
        this.env(source).render(
          ENTRY_TEMPLATE,
          { ...context, ie_chart: opts.chart },
          (err, html) => {
            if (err) return reject(new OverlayRenderError(parseNunjucksError(err)));
            let out = html ?? '';
            if (opts.styleHref) out = injectStyle(out, opts.styleHref);
            if (opts.runtime) out = injectRuntime(out, context, opts.runtime);
            resolve(out);
          },
        );
      } catch (err) {
        reject(new OverlayRenderError(parseNunjucksError(err)));
      }
    });
  }

  /** Browser JS registering every template in `window.nunjucksPrecompiled`. */
  precompile(source: RenderSource): string {
    const hit = this.precompiled.get(source.key);
    if (hit) return hit;
    const env = this.env(source);
    let out = '';
    try {
      for (const [name, src] of source.templates) {
        out += nunjucks.precompileString(src, { name, env });
      }
    } catch (err) {
      throw new OverlayRenderError(parseNunjucksError(err));
    }
    this.remember(this.precompiled, source.key, out);
    return out;
  }

  private env(source: RenderSource): nunjucks.Environment {
    const hit = this.envs.get(source.key);
    if (hit) return hit;
    const loader = {
      getSource: (name: string) => {
        const src = source.templates.get(name.replace(/^\.\//, ''));
        if (src === undefined) throw new Error(`template not found: ${name}`);
        return { src, path: name, noCache: false };
      },
    };
    const env = hardenEnvironment(
      registerFilters(
        new nunjucks.Environment([loader as unknown as nunjucks.ILoader], {
          autoescape: true,
          throwOnUndefined: false,
        }),
      ),
    );
    this.remember(this.envs, source.key, env);
    return env;
  }

  private remember<T>(map: Map<string, T>, key: string, value: T): void {
    map.set(key, value);
    if (map.size > OverlayRenderer.MAX_CACHE) map.delete(map.keys().next().value!);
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
