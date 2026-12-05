import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OverlayStore } from './store.js';
import { logger } from '../logger.js';

/**
 * First run only: when no overlays exist, create `driver-tag` from the
 * converted public/assets/driver-tag.html (bundled as a seed template), plus
 * wsu.style.css if the operator has added it to public/assets.
 */
export async function seedOverlays(
  store: OverlayStore,
  template: string,
  staticRoots: string[],
): Promise<void> {
  if (store.list().length > 0) return;
  const files = [{ path: 'index.njk', content: Buffer.from(template) }];
  const css = staticRoots
    .map((root) => join(root, 'assets', 'wsu.style.css'))
    .find((p) => existsSync(p));
  if (css) files.push({ path: 'wsu.style.css', content: readFileSync(css) });
  await store.create({ slug: 'driver-tag', name: 'Driver tag', files });
  logger.info('[overlays] Seeded overlay "driver-tag"', { withStylesheet: Boolean(css) });
}
