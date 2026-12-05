// Browser files for overlay pages, bundled into the server as strings (Vite
// `?raw`) so dev and the built server serve identical bytes without locating
// node_modules at runtime. Only imported by api.ts/server-init (Vite contexts).
import runtimeJs from './runtime.js?raw';
import filtersJs from './filters.js?raw';
import nunjucksSlim from 'nunjucks/browser/nunjucks-slim.min.js?raw';
import idiomorphEsm from 'idiomorph?raw';
import driverTagSeed from './seeds/driver-tag.njk?raw';

export interface OverlayStaticAssets {
  runtimeJs: string;
  filtersJs: string;
  nunjucksSlim: string;
  idiomorphEsm: string;
}

export const OVERLAY_ASSETS: OverlayStaticAssets = {
  runtimeJs,
  filtersJs,
  nunjucksSlim,
  idiomorphEsm,
};
export const DRIVER_TAG_SEED = driverTagSeed;
