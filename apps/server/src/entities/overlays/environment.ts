import nunjucks from 'nunjucks';
import type { RenderErrorInfo } from '@iracing-engineer/types';
import { registerFilters } from './browser/filters.js';
import { hardenEnvironment } from './sandbox.js';

// What the server thread (precompile) and the render worker (render) share.

/** A sandboxed environment over an overlay's templates. */
export function createEnvironment(templates: Map<string, string>): nunjucks.Environment {
  const loader = {
    getSource: (name: string) => {
      const src = templates.get(name.replace(/^\.\//, ''));
      if (src === undefined) throw new Error(`template not found: ${name}`);
      return { src, path: name, noCache: false };
    },
  };
  return hardenEnvironment(
    registerFilters(
      new nunjucks.Environment([loader as unknown as nunjucks.ILoader], {
        autoescape: true,
        throwOnUndefined: false,
      }),
    ),
  );
}

/** A cache of the newest 64 entries. */
export function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.set(key, value);
  if (map.size > 64) map.delete(map.keys().next().value!);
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
