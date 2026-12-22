import { expect, test } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { capture, isPhone } from '../Utilities/screenshots';
import { actualsOf, forecastOf, lapsCompletedOf, scheduleIdOf } from '../Utilities/schedules';
import { startDrive, type RunningDrive } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';

// Started before the on-plan shot and stopped after the suite, pass or fail, so no simulator is left publishing.
let drive: RunningDrive | undefined;

export const RaceControlScheduleScreenshotsSuite: TestSuite = {
  id: 4,
  name: 'Race Control Schedule Screenshots',
  purpose:
    "Show Race Control's Schedule view on a race going to plan, and on one two repairs have pushed off plan: the drift, the incident's cost and the ways to adjust the plan",
  tag: [TAGS.screenshots],
  afterAll: () => drive?.stop(),
  steps: [
    {
      action: `Open Race Control's Schedule view and choose ${SCHEDULES.live.name}`,
      expectedOutcome:
        'The race is off plan and behind it: the Incident above Plan vs forecast, and Ways to adjust below it',
      test: async ({ page }, testInfo) => {
        test.skip(isPhone(testInfo), 'Desktop only');
        await page.goto('/race-control?view=schedule');
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        await expect(page.getByRole('heading', { name: SCHEDULES.live.name })).toBeVisible();
        await expect(page.getByText('Off plan', { exact: true })).toBeVisible();
        await expect(page.getByText(/Behind plan \+\d+ min/)).toBeVisible();
        await expect(page.getByRole('region', { name: 'Incident', exact: true })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Plan vs forecast' })).toBeVisible();
        await expect(page.getByRole('region', { name: 'Ways to adjust' })).toBeVisible();
        // The incident takes Now and Next's place.
        await expect(page.getByRole('region', { name: 'Now', exact: true })).toHaveCount(0);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/race-control-schedule-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'race-control-schedule');
      },
    },
    {
      action: `The team's racing PC drives ${SCHEDULES.liveOnPlan.name} on, at real speed`,
      expectedOutcome: "The simulator is publishing from the race's next lap",
      test: async ({ page }) => {
        // Without telemetry the race reads Stale; at real speed it adds no lap before the shot.
        const race = SCHEDULES.liveOnPlan;
        const id = await scheduleIdOf(page.request, race.name);
        const lapsBefore = lapsCompletedOf(await actualsOf(page.request, id));
        const { raceEnd } = await forecastOf(page.request, id);
        drive = startDrive({
          subSession: race.sessionBase,
          carIdx: race.carIdx,
          driverId: race.inTheCarId,
          driverName: race.inTheCar,
          // Its own racing PC: the Spotter suite drives the other race at the same time, and one client id in two
          // sessions confuses the server's view of both.
          clientId: 'e2e-racing-pc-bathurst',
          carNumber: race.carNumber,
          startLap: lapsBefore + 1,
          raceTimeLeftS: (Date.parse(raceEnd.at) - Date.now()) / 1000,
          laps: 2,
          lapTimeS: race.lapTimeS,
          speed: 1,
        });
      },
    },
    {
      action: `Choose ${SCHEDULES.liveOnPlan.name}`,
      expectedOutcome: `The race is live and on plan, with its driver in the car on slot ${SCHEDULES.liveOnPlan.runningSlot} and nothing to adjust`,
      test: async ({ page }) => {
        await chooseLiveSchedule(page, SCHEDULES.liveOnPlan.name);

        await expect(page.getByRole('heading', { name: SCHEDULES.liveOnPlan.name })).toBeVisible();
        // The header, the status details (hidden until opened) and the sub-header each tag the telemetry; all read Live
        // once it is fresh.
        await expect(
          page.getByText('Live', { exact: true }).filter({ visible: true }).first(),
          'The telemetry should be fresh',
        ).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText('Stale', { exact: true })).toHaveCount(0);
        await expect(page.getByText('On plan', { exact: true })).toBeVisible();
        const running = page
          .getByRole('list', { name: 'Forecast slots' })
          .getByRole('listitem', { name: `Slot ${SCHEDULES.liveOnPlan.runningSlot}`, exact: true });
        await expect(running, 'The running slot should say who is in the car').toContainText(
          'In the car',
        );
        await expect(running).toContainText(SCHEDULES.liveOnPlan.inTheCar);
        await expect(page.getByRole('region', { name: 'Incident', exact: true })).toHaveCount(0);
        await expect(page.getByRole('region', { name: 'Ways to adjust' })).toHaveCount(0);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/race-control-schedule-on-plan-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'race-control-schedule-on-plan');
      },
    },
  ],
};

suiteRunner(RaceControlScheduleScreenshotsSuite);
