import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { capture, scrollToTopOnPhone } from '../Utilities/screenshots';
import { scheduleIdOf } from '../Utilities/schedules';
import { TAGS } from '../Utilities/tags';

const MEMBERS = ['Jordan Hayes', 'Alex Moreau', 'Priya Natarajan', 'Tom Becker'];

export const SchedulePlannerScreenshotsSuite: TestSuite = {
  id: 3,
  name: 'Schedule Planner Screenshots',
  purpose:
    "Show the Schedule Planner as an owner sees it while the team signs up, for a team of four and a team of eight: who is on the team, who can't drive when, and the slots half filled",
  tag: [TAGS.screenshots],
  steps: [
    {
      action: "Open Spa 8 Hours' schedule page",
      expectedOutcome: 'The four members and the five signed-up drivers show',
      test: async ({ page }) => {
        const id = await scheduleIdOf(page.request, SCHEDULES.planner.name);
        await page.goto(`/schedule/${id}`);

        const team = page.getByRole('table', { name: 'Team' });
        for (const member of MEMBERS) {
          await expect(team, `${member} should be on the team`).toContainText(member);
        }
        await expect(
          page
            .getByRole('group', { name: 'Driver, slot 5' })
            .getByRole('button', { name: 'Jordan Hayes' }),
          'The last signed-up slot should show its driver',
        ).toHaveAttribute('aria-pressed', 'true');
      },
    },
    {
      action: 'Scroll to the signup slots and take the screenshot',
      expectedOutcome: 'Docs/screenshots/schedule-planner-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await scrollToTopOnPhone(page.getByRole('region', { name: 'Signup' }), testInfo);
        await capture(page, testInfo, 'schedule-planner');
      },
    },
    {
      action: "Open Daytona 24 Hours' schedule page",
      expectedOutcome: 'The eight members and the six signed-up drivers show',
      test: async ({ page }) => {
        const id = await scheduleIdOf(page.request, SCHEDULES.largeTeam.name);
        await page.goto(`/schedule/${id}`);

        const team = page.getByRole('table', { name: 'Team' });
        for (const member of SCHEDULES.largeTeam.members) {
          await expect(team, `${member} should be on the team`).toContainText(member);
        }
        await expect(
          page
            .getByRole('group', { name: 'Driver, slot 6' })
            .getByRole('button', { name: 'Tom Becker' }),
          'The last signed-up slot should show its driver',
        ).toHaveAttribute('aria-pressed', 'true');
      },
    },
    {
      action: 'Scroll to the signup slots and take the screenshot',
      expectedOutcome:
        'Docs/screenshots/schedule-planner-large-team-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await scrollToTopOnPhone(page.getByRole('region', { name: 'Signup' }), testInfo);
        await capture(page, testInfo, 'schedule-planner-large-team');
      },
    },
  ],
};

suiteRunner(SchedulePlannerScreenshotsSuite);
