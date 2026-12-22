import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { TAGS } from '../Utilities/tags';

const [jordan, alex, priya, tom] = SCHEDULES.live.stintDrivers;

export const RaceControlSpotterSuite: TestSuite = {
  id: 8,
  name: 'Race Control Spotter',
  purpose:
    "Verify that a team member can check the pit plan and look back over the team's laps, stint by stint, from the Spotter",
  tag: [TAGS.UserWorkflow, TAGS.Smoke],
  steps: [
    {
      action: `Open Race Control's Spotter view and choose ${SCHEDULES.live.name}`,
      expectedOutcome: 'The Pit plan shows, with its Plan tab selected',
      test: async ({ page }) => {
        await page.goto('/race-control?view=spotter');
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await expect(pitPlan).toBeVisible();
        await expect(pitPlan.getByRole('tab', { name: 'Plan' })).toHaveAttribute(
          'aria-selected',
          'true',
        );
      },
    },
    {
      action: 'Choose the Laps tab',
      expectedOutcome:
        "Tom's running stint is open with its laps, newest first, and the earlier stints are listed closed, each with its driver and averages",
      test: async ({ page }) => {
        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await pitPlan.getByRole('tab', { name: 'Laps' }).click();

        const running = pitPlan.locator('details', { hasText: `Stint 4 · ${tom}` });
        await expect(running, "Tom's stint should be open").toHaveAttribute('open', '');
        // Read the stint as it stands: another suite (002) may have driven the race on past the fixture's lap 89.
        await expect(running.locator('summary')).toContainText('from lap 84');
        await expect(running.getByRole('rowheader').first()).toBeVisible();
        const laps = (await running.getByRole('rowheader').allTextContents()).map((t) =>
          Number.parseInt(t, 10),
        );
        expect(laps, 'The laps should come newest first').toEqual([...laps].sort((a, b) => b - a));
        expect(
          laps[0],
          'The newest lap should be at least the seeded lap 89',
        ).toBeGreaterThanOrEqual(89);
        expect(laps.at(-1), "The oldest should be Tom's out lap").toBe(84);

        for (const [stint, driver] of [
          [3, priya],
          [2, alex],
          [1, jordan],
        ] as const) {
          const group = pitPlan.locator('details', { hasText: `Stint ${stint} · ${driver}` });
          await expect(group, `Stint ${stint} should be listed closed`).not.toHaveAttribute('open');
          await expect(group.locator('summary')).toContainText(/avg \d:\d\d\.\d · \d\.\d\d L\/lap/);
        }
      },
    },
    {
      action: `Open stint 2 (${alex})`,
      expectedOutcome: 'Its laps show, with the out lap, the in lap and the contact lap marked',
      test: async ({ page }) => {
        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        const stint = pitPlan.locator('details', { hasText: `Stint 2 · ${alex}` });
        await stint.locator('summary').click();

        await expect(stint).toHaveAttribute('open', '');
        // A row's header is its lap number, then (for screen readers) what it counts for.
        const lap = (n: number) =>
          stint
            .getByRole('row')
            .filter({ has: page.getByRole('rowheader', { name: new RegExp(`^${n}\\b`) }) });
        await expect(lap(29), "Alex's first lap should be an out lap").toContainText('out lap');
        await expect(lap(38), 'The contact lap should be an outlier').toContainText('outlier');
        await expect(lap(56), "Alex's last lap should be an in lap").toContainText('in lap');
      },
    },
    {
      action: `Reload the page and choose ${SCHEDULES.live.name} again`,
      expectedOutcome: 'The Laps tab is still selected and the stints are back',
      test: async ({ page }) => {
        await page.reload();
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await expect(pitPlan.getByRole('tab', { name: 'Laps' })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await expect(pitPlan.locator('details', { hasText: `Stint 1 · ${jordan}` })).toBeVisible();
      },
    },
    {
      action: 'Choose the Plan tab',
      expectedOutcome: 'The plan shows again',
      test: async ({ page }) => {
        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await pitPlan.getByRole('tab', { name: 'Plan' }).click();

        await expect(pitPlan.getByRole('tab', { name: 'Plan' })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await expect(pitPlan.getByRole('tabpanel', { name: 'Plan' })).toBeVisible();
        // The plan has collapsible workings of its own: check the Laps panel itself is gone.
        await expect(pitPlan.getByRole('tabpanel', { name: 'Laps' })).toHaveCount(0);
      },
    },
  ],
};

suiteRunner(RaceControlSpotterSuite);
