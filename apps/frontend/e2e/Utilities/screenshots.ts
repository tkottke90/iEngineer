import path from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';

// The screenshot suites' output (Docs/Specs/e2e-screenshots.md): committed images in Docs/screenshots/, named after the
// view and the project that took them.

const OUT_DIR = path.join(import.meta.dirname, '..', '..', '..', '..', 'Docs', 'screenshots');

export function isPhone(testInfo: TestInfo): boolean {
  return testInfo.project.name === 'screenshots-phone';
}

/**
 * On a phone, scrolls the region's top to the top of the screen: the panels stack, and the one wanted may be far down.
 * Playwright's own scrolling centres a region taller than the screen. Desktop is left as it is.
 */
export async function scrollToTopOnPhone(region: Locator, testInfo: TestInfo): Promise<void> {
  await region.evaluate((el, phone) => {
    if (!phone) return;
    el.style.scrollMarginTop = '12px';
    el.scrollIntoView({ block: 'start' });
  }, isPhone(testInfo));
}

/** Saves the viewport as Docs/screenshots/<view>-<desktop|phone>.png and attaches it to the report. */
export async function capture(page: Page, testInfo: TestInfo, view: string): Promise<void> {
  const name = `${view}-${isPhone(testInfo) ? 'phone' : 'desktop'}`;
  const file = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
}
