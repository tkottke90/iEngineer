import { expect, test } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { CLIENT_INSTALLERS, SERVER_VERSION } from '../Fixtures';
import { capture, isPhone } from '../Utilities/screenshots';
import { TAGS } from '../Utilities/tags';

// The installers come from the fake GitHub (Environment/fake-github.ts), named for the server's version.

const { exe, msi } = CLIENT_INSTALLERS;

export const GetClientScreenshotsSuite: TestSuite = {
  id: 7,
  name: 'Get Client Screenshots',
  purpose:
    "Show the Get client page: the Windows app's setup exe and MSI for the server's version, ready to download",
  tag: [TAGS.screenshots],
  steps: [
    {
      action: 'Open the Get client page',
      expectedOutcome: "Both installers are offered with the server's version, names and sizes",
      test: async ({ page }, testInfo) => {
        test.skip(isPhone(testInfo), 'Desktop only');
        await page.goto('/get-client');

        const panel = page.getByRole('region', { name: 'Get the client' });
        await expect(panel).toContainText(`version ${SERVER_VERSION}`);
        await expect(panel.getByRole('link', { name: exe.label })).toContainText(exe.shownSize);
        await expect(panel.getByRole('link', { name: msi.label })).toContainText(msi.shownSize);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/get-client-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'get-client');
      },
    },
  ],
};

suiteRunner(GetClientScreenshotsSuite);
