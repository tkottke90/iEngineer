import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

// The screenshot suites' output (Docs/Specs/e2e-screenshots.md): committed images in Docs/screenshots/, named after the
// view and the project that took them.

const OUT_DIR = path.join(import.meta.dirname, '..', '..', '..', '..', 'Docs', 'screenshots');

export function isPhone(testInfo: TestInfo): boolean {
  return testInfo.project.name === 'screenshots-phone';
}

/** Saves the viewport as Docs/screenshots/<view>-<desktop|phone>.png and attaches it to the report. */
export async function capture(page: Page, testInfo: TestInfo, view: string): Promise<void> {
  const name = `${view}-${isPhone(testInfo) ? 'phone' : 'desktop'}`;
  const file = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
}
