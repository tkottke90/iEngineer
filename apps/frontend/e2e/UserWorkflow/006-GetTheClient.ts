import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { CLIENT_INSTALLERS, SERVER_VERSION } from '../Fixtures';
import { TAGS } from '../Utilities/tags';

// GitHub is the fake one (Environment/fake-github.ts): the server streams the installers from it as it would from the
// real Release.

const { exe, msi } = CLIENT_INSTALLERS;

export const GetTheClientSuite: TestSuite = {
  id: 6,
  name: 'Get The Client',
  purpose:
    'Verify that a signed-in user can download the Windows app that matches their server from the web app, without going to GitHub',
  tag: [TAGS.UserWorkflow, TAGS.Smoke],
  steps: [
    {
      action: 'Open the account menu from the avatar in the header',
      expectedOutcome: 'The menu offers Get client',
      test: async ({ page }) => {
        await page.goto('/');
        await page.getByRole('button', { name: /^Account menu/ }).click();

        await expect(page.getByRole('link', { name: 'Get client' })).toBeVisible();
      },
    },
    {
      action: 'Choose Get client',
      expectedOutcome:
        "The Get the client page names the server's version and offers the setup exe and the MSI with their names and sizes",
      test: async ({ page }) => {
        await page.getByRole('link', { name: 'Get client' }).click();

        await expect(page).toHaveURL(/\/get-client$/);
        const panel = page.getByRole('region', { name: 'Get the client' });
        await expect(panel).toContainText(
          `The Windows app for this server, version ${SERVER_VERSION}.`,
        );
        const setup = panel.getByRole('link', { name: exe.label });
        await expect(setup).toContainText(`${exe.name(SERVER_VERSION)} · ${exe.shownSize}`);
        const package_ = panel.getByRole('link', { name: msi.label });
        await expect(package_).toContainText(`${msi.name(SERVER_VERSION)} · ${msi.shownSize}`);
      },
    },
    {
      action: `Click ${exe.label}`,
      expectedOutcome: `The browser saves ${exe.name(SERVER_VERSION)}, the whole installer`,
      test: async ({ page }) => {
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('link', { name: exe.label }).click(),
        ]);

        expect(download.suggestedFilename()).toBe(exe.name(SERVER_VERSION));
        const file = await readFile(await download.path());
        expect(file.length, 'The whole installer should arrive').toBe(exe.size);
        expect([...file.subarray(0, exe.magic.length)], 'It should be the exe').toEqual(exe.magic);
      },
    },
    {
      action: `Click ${msi.label}`,
      expectedOutcome: `The browser saves ${msi.name(SERVER_VERSION)}, the whole installer`,
      test: async ({ page }) => {
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('link', { name: msi.label }).click(),
        ]);

        expect(download.suggestedFilename()).toBe(msi.name(SERVER_VERSION));
        const file = await readFile(await download.path());
        expect(file.length, 'The whole installer should arrive').toBe(msi.size);
        expect([...file.subarray(0, msi.magic.length)], 'It should be the MSI').toEqual(msi.magic);
      },
    },
  ],
};

suiteRunner(GetTheClientSuite);
