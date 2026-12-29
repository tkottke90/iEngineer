/** One documentation screenshot: the web app alone, with every answer from fixtures (Docs/Specs/docs-screenshots.md). */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { LiveScopeMessage } from '@iracing-engineer/types';

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
/** The feeds treat three seconds of silence as a dead socket. */
const PUSH_MS = 1000;
/** Channels the server pushes again and again; the others are only asked for once. */
const PUSHED = ['dashboard', 'race'];

export interface Shot {
  /** The page to open, with its query. */
  path: string;
  viewport: keyof typeof VIEWPORTS;
  /** The moment the browser's clock stands at. */
  now: number;
  /** GET answers by pathname. */
  api: Record<string, unknown>;
  /** Each live channel's subscribe reply. */
  channels?: Record<string, unknown>;
  scope?: LiveScopeMessage;
  /** Fails until what the picture is about is on screen. */
  ready: (page: Page) => Promise<void>;
  /** Crops the picture to one part of the page. */
  region?: (page: Page) => ReturnType<Page['locator']>;
}

/** Answers the app's requests and live feed; returns what had no fixture. */
async function fake(page: Page, shot: Shot): Promise<Set<string>> {
  const missing = new Set<string>();

  await page.route(
    (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/o/'),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      const method = route.request().method();
      if (method === 'GET' && pathname in shot.api) {
        return route.fulfill({ json: shot.api[pathname] });
      }
      missing.add(`${method} ${pathname}`);
      return route.fulfill({ status: 404, json: {} });
    },
  );

  await page.routeWebSocket(
    (url) => url.pathname === '/ws',
    (ws) => {
      const timers: NodeJS.Timeout[] = [];
      const send = (type: string, details: unknown) => ws.send(JSON.stringify({ type, details }));
      ws.onClose(() => timers.forEach(clearInterval));
      ws.onMessage((raw) => {
        const { type } = JSON.parse(String(raw)) as { type: string };
        const [channel, verb] = [type.slice(0, type.lastIndexOf(':')), type.split(':').pop()];
        if (verb === 'unsubscribe') return;
        if (verb !== 'subscribe' || !shot.channels || !(channel in shot.channels)) {
          missing.add(`ws ${type}`);
          return;
        }
        if (shot.scope) send('live:scope', shot.scope);
        send(`${channel}:subscribe:reply`, shot.channels[channel]);
        if (PUSHED.includes(channel)) {
          timers.push(
            setInterval(() => send(`${channel}:update`, shot.channels![channel]), PUSH_MS),
          );
        }
      });
    },
  );

  return missing;
}

/**
 * Declares the shot named after its file: `race-control.shot.ts`, passing `import.meta.url`, writes
 * `race-control.png`. (Playwright's own idea of a test's file is this one.)
 */
export function defineShot(file: string, shot: Shot): void {
  const name = path.basename(new URL(file).pathname, '.shot.ts');
  test.describe(() => {
    const { viewport, isMobile, hasTouch } = VIEWPORTS[shot.viewport];
    test.use({ viewport, isMobile, hasTouch, deviceScaleFactor: 2 });

    test(name, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.setFixedTime(shot.now);
      const missing = await fake(page, shot);

      await page.goto(shot.path);
      // A missing fixture is reported ahead of the failure it causes on the page.
      await shot.ready(page).catch((error: unknown) => {
        expect([...missing], 'requests with no fixture').toEqual([]);
        expect(errors, 'page errors').toEqual([]);
        throw error;
      });
      await page.evaluate(() => document.fonts.ready);

      expect([...missing], 'requests with no fixture').toEqual([]);
      expect(errors, 'page errors').toEqual([]);
      await expect(shot.region?.(page) ?? page).toHaveScreenshot(`${name}.png`, {
        // The default is `css`, which would halve the picture.
        scale: 'device',
        animations: 'disabled',
        caret: 'hide',
        maxDiffPixels: 0,
        threshold: 0.05,
      });
    });
  });
}
