import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { TAGS } from '../Utilities/tags';

export const FindTheLiveRaceSuite: TestSuite = {
  id: 1,
  name: 'Find The Live Race',
  purpose:
    'Verify that a team member can find their schedules and follow the race under way, with who is in the car, from Race Control',
  tag: [TAGS.UserWorkflow, TAGS.Smoke],
  steps: [
    {
      action: 'Open the schedule list',
      expectedOutcome: 'Every schedule the member is on is listed, the Live race among them',
      test: async ({ page }) => {
        await page.goto('/schedule');

        const list = page.getByRole('list', { name: 'Schedules' });
        for (const schedule of Object.values(SCHEDULES)) {
          await expect(list, `${schedule.name} should be listed`).toContainText(schedule.name);
        }
      },
    },
    {
      action: "Open Race Control's Schedule view",
      expectedOutcome: 'The Live race is shown, with its driver in the car on the running slot',
      test: async ({ page }) => {
        await page.goto('/race-control?view=schedule');

        await expect(page.getByRole('heading', { name: SCHEDULES.live.name })).toBeVisible();
        const running = page
          .getByRole('list', { name: 'Forecast slots' })
          .getByRole('listitem', { name: 'Slot 4', exact: true });
        await expect(running, 'The running slot should say who is in the car').toContainText(
          'In the car',
        );
        await expect(running).toContainText(SCHEDULES.live.inTheCar);
      },
    },
  ],
};

suiteRunner(FindTheLiveRaceSuite);
