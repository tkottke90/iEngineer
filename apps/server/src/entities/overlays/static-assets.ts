import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// The hub bundled these through Vite `?raw` imports. The server reads them once at startup instead: the browser files
// next to this module (copied into dist by scripts/copy-overlay-assets.mjs) and the vendored libraries from
// node_modules. A missing file throws, so a broken install fails startup rather than serving overlays without a runtime.

export interface OverlayStaticAssets {
  runtimeJs: string;
  filtersJs: string;
  nunjucksSlim: string;
  idiomorphEsm: string;
}

const require = createRequire(import.meta.url);
const local = (...parts: string[]) =>
  readFileSync(path.join(import.meta.dirname, ...parts), 'utf8');

export function loadOverlayAssets(): OverlayStaticAssets {
  return {
    runtimeJs: local('browser', 'runtime.js'),
    filtersJs: local('browser', 'filters.js'),
    nunjucksSlim: readFileSync(require.resolve('nunjucks/browser/nunjucks-slim.min.js'), 'utf8'),
    idiomorphEsm: readFileSync(require.resolve('idiomorph/dist/idiomorph.esm.js'), 'utf8'),
  };
}

/** The first-run example overlay (the converted driver-tag page). */
export function loadDriverTagSeed(): string {
  return local('seeds', 'driver-tag.njk');
}
