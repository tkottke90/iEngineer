/** The zoom on screenshots, in the built site (Docs/Specs/docs-screenshots.md, Zoom). */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const docs = path.join(import.meta.dirname, '..');
const site = path.join(docs, '.cache', 'site');

test.beforeAll(() => {
  execFileSync('npx', ['eleventy', `--output=${site}`], { cwd: docs, stdio: 'inherit' });
  execFileSync('npx', ['tailwindcss', '-i', 'src/styles.css', '-o', `${site}/css/styles.css`], {
    cwd: docs,
    stdio: 'inherit',
  });
});

/** Opens the page with the screenshots, every request answered from the build. */
async function openPage(page: Page) {
  await page.route('**/*', (route) => {
    let file = path.join(site, new URL(route.request().url()).pathname);
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  await page.goto('/docs/getting-started/');
}

const dialogs = (page: Page) => page.locator('dialog.shot-dialog');
const link = (page: Page) => page.locator('a.shot-open').first();

test('a click opens the dialog, and another switches to full size and back', async ({ page }) => {
  await openPage(page);
  const dialog = dialogs(page).first();
  const zoom = dialog.getByRole('button', { name: 'Full size' });
  const image = zoom.locator('img');

  await link(page).click();
  await expect(dialog).toBeVisible();
  const fitted = (await image.boundingBox())!.width;
  expect(fitted).toBeLessThanOrEqual(page.viewportSize()!.width);

  await zoom.click();
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  expect((await image.boundingBox())!.width).toBeGreaterThan(fitted);

  await zoom.click();
  await expect(zoom).toHaveAttribute('aria-pressed', 'false');
});

test('the close button, Escape and the backdrop each close it', async ({ page }) => {
  await openPage(page);
  const dialog = dialogs(page).first();

  await link(page).click();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  await link(page).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await link(page).click();
  await page.mouse.click(2, 2);
  await expect(dialog).toBeHidden();
});

test('the keyboard opens it, and focus returns to the image', async ({ page }) => {
  await openPage(page);
  await link(page).focus();
  await page.keyboard.press('Enter');
  await expect(dialogs(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(link(page)).toBeFocused();
});

test('it fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page);
  await link(page).click();
  const box = (await dialogs(page).first().boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // The page itself never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
