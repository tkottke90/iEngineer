/**
 * Stands in for Tauri under the desktop client's page: `invoke` answers from the shot's fixtures, and listening for an
 * event succeeds without one ever arriving. What Windows draws (tray, installer, dialogs) cannot be shot this way.
 */
import type { Page } from '@playwright/test';

export async function fakeTauri(
  page: Page,
  answers: Record<string, unknown>,
  missing: Set<string>,
): Promise<void> {
  await page.exposeFunction('__missingCommand', (cmd: string) => missing.add(`invoke ${cmd}`));
  await page.addInitScript((fixtures) => {
    const w = window as unknown as Record<string, unknown>;
    const all: Record<string, unknown> = {
      'plugin:event|listen': 1,
      'plugin:event|unlisten': null,
      'plugin:window|is_maximized': false,
      ...fixtures,
    };
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string) => {
        if (cmd in all) return all[cmd];
        await (w.__missingCommand as (c: string) => Promise<void>)(cmd);
        throw new Error(`no fixture for ${cmd}`);
      },
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  }, answers);
}
