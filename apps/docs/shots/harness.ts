/** One documentation screenshot: one app alone, with every answer from fixtures (Docs/Specs/docs-screenshots.md). */
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { LiveScopeMessage } from '@iracing-engineer/types';
import { fakeTauri } from './tauri.js';

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
  /** A desktop tall enough for a panel that would otherwise scroll inside the Spotter view. */
  tall: { viewport: { width: 1440, height: 1900 }, isMobile: false, hasTouch: false },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  /** The desktop client's window as it first opens (tauri.conf.json). */
  client: { viewport: { width: 1000, height: 700 }, isMobile: false, hasTouch: false },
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
  /**
   * Set for a shot of the desktop client, which is served in place of the web app: each Tauri command's answer.
   * `path`, `api` and the live fields are then the web app's and stay empty.
   */
  tauri?: Record<string, unknown>;
  /** Answers by pathname for GET, by `METHOD pathname` otherwise. A `Reply` sets the status. */
  api: Record<string, unknown>;
  /** The browser's localStorage before the page loads. */
  storage?: Record<string, string>;
  /** Each live channel's subscribe reply. */
  channels?: Record<string, unknown>;
  scope?: LiveScopeMessage;
  /** Channels the server refuses for this user, as it does a viewer with no live session. */
  parked?: string[];
  /** Fails until what the picture is about is on screen. */
  ready: (page: Page) => Promise<void>;
  /** Crops the picture to one part of the page. */
  region?: (page: Page) => ReturnType<Page['locator']>;
}

/** An answer that is not a 200, or not JSON: with a `contentType`, `body` is sent as it is. */
export class Reply {
  constructor(
    readonly status: number,
    readonly body: unknown,
    readonly contentType?: string,
  ) {}
}

/** Answers the app's requests and live feed; returns what had no fixture. */
async function fake(page: Page, shot: Shot): Promise<Set<string>> {
  const missing = new Set<string>();

  await page.route(
    (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/o/'),
    async (route) => {
      const { pathname } = new URL(route.request().url());
      const method = route.request().method();
      const key = method === 'GET' ? pathname : `${method} ${pathname}`;
      if (key in shot.api) {
        const answer = shot.api[key];
        if (!(answer instanceof Reply)) return route.fulfill({ json: answer });
        const { status, body, contentType } = answer;
        return route.fulfill(
          contentType ? { status, contentType, body: String(body) } : { status, json: body },
        );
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
        if (shot.parked?.includes(channel)) {
          send('system:error:not_bound', { channel });
          return;
        }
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
    if (shot.tauri) test.use({ baseURL: `http://localhost:${process.env.SHOTS_CLIENT_PORT}` });

    test(name, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.clock.setFixedTime(shot.now);
      const missing = await fake(page, shot);
      if (shot.tauri) await fakeTauri(page, shot.tauri, missing);
      if (shot.storage) {
        await page.addInitScript((entries) => {
          for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
        }, shot.storage);
      }

      await page.goto(shot.path);
      // A missing fixture is reported ahead of the failure it causes on the page.
      await shot.ready(page).catch((error: unknown) => {
        expect([...missing], 'requests with no fixture').toEqual([]);
        expect(errors, 'page errors').toEqual([]);
        throw error;
      });
      await page.evaluate(() => document.fonts.ready);
      // A select keeps the text position it was first laid out with, so one drawn before its web font arrived sits a
      // pixel off. Laying them all out again makes the picture independent of how fast the fonts loaded.
      await page.evaluate(() => {
        for (const select of document.querySelectorAll('select')) {
          const { display } = select.style;
          select.style.display = 'none';
          void select.offsetHeight;
          select.style.display = display;
        }
      });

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
