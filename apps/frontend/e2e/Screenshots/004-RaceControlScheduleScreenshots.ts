import { expect, test } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { capture, isPhone } from '../Utilities/screenshots';
import { TAGS } from '../Utilities/tags';

export const RaceControlScheduleScreenshotsSuite: TestSuite = {
  id: 4,
  name: 'Race Control Schedule Screenshots',
  purpose:
    "Show Race Control's Schedule view on a race two repairs have pushed off plan: the drift, the incident's cost and the ways to adjust the plan",
  tag: [TAGS.screenshots],
  steps: [
    {
      action: "Open Race Control's Schedule view on the Live race",
      expectedOutcome:
        'The race is off plan and behind it, with the Incident and Ways to adjust panels',
      test: async ({ page }, testInfo) => {
        test.skip(isPhone(testInfo), 'Desktop only');
        await page.goto('/race-control?view=schedule');

        await expect(page.getByRole('heading', { name: SCHEDULES.live.name })).toBeVisible();
        await expect(page.getByText('Off plan', { exact: true })).toBeVisible();
        await expect(page.getByText(/Behind plan \+\d+ min/)).toBeVisible();
        await expect(page.getByRole('region', { name: 'Incident', exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Ways to adjust' })).toBeVisible();
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/race-control-schedule-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'race-control-schedule');
      },
    },
  ],
};

suiteRunner(RaceControlScheduleScreenshotsSuite);
