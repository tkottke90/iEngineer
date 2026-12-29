import { readFileSync } from 'node:fs';

const root = new URL('../../../../package.json', import.meta.url);
const release = process.env.DOCS_VERSION || JSON.parse(readFileSync(root, 'utf8')).version;

export default {
  name: 'iEngineer',
  tagline: 'Live race strategy, camera control and stream overlays for iRacing teams.',
  // A patch only fixes things, so the docs are versioned by minor.
  version: release.split('.').slice(0, 2).join('.'),
  pathPrefix: process.env.DOCS_PATH_PREFIX || '/',
};
