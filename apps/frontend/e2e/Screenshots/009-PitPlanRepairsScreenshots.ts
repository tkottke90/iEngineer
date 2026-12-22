import { expect, type Page } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { capture, scrollToTopOnPhone } from '../Utilities/screenshots';
import { actualsOf, forecastOf, lapsCompletedOf, scheduleIdOf } from '../Utilities/schedules';
import { startDrive, type RunningDrive } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';

// One drive at a time, each with its own pit menu; stopped after the suite, pass or fail, so no simulator is left
// publishing.
let drive: RunningDrive | undefined;

/** Drives the Live race on from its next lap, with these repairs in the pit menu (seconds). */
async function driveWithRepairs(page: Page, repairLeftS: number, optRepairLeftS: number) {
  drive?.stop();
  // Read from the race, not the fixture: an earlier drive (or the desktop run) has driven it on.
  const id = await scheduleIdOf(page.request, SCHEDULES.live.name);
  const lapsBefore = lapsCompletedOf(await actualsOf(page.request, id));
  const { raceEnd } = await forecastOf(page.request, id);
  drive = startDrive({
    subSession: SCHEDULES.live.sessionBase,
    carIdx: SCHEDULES.live.carIdx,
    driverId: SCHEDULES.live.inTheCarId,
    driverName: SCHEDULES.live.inTheCar,
    carNumber: SCHEDULES.live.carNumber,
    startLap: lapsBefore + 1,
    raceTimeLeftS: (Date.parse(raceEnd.at) - Date.now()) / 1000,
    laps: 12,
    lapTimeS: SCHEDULES.live.lapTimeS,
    cars: 20,
    speed: 10,
    tank: 104,
    fuel: 70,
    burn: 3.1,
    repairLeftS,
    optRepairLeftS,
  });
}

export const PitPlanRepairsScreenshotsSuite: TestSuite = {
  id: 9,
  name: 'Pit Plan Repairs Screenshots',
  purpose:
    "Show the Spotter's Pit plan with repairs in the pit menu: optional repairs only, then required and optional repairs",
  tag: [TAGS.screenshots],
  slow: 'The simulator drives laps until the pit plan has what it needs, twice',
  afterAll: () => drive?.stop(),
  steps: [
    {
      action:
        "The team's racing PC drives the Live race on with 5 min of optional repairs in the pit menu",
      expectedOutcome: "The simulator is publishing from the race's next lap",
      test: async ({ page }) => {
        await driveWithRepairs(page, 0, 300);
      },
    },
    {
      action: "Open Race Control's Spotter view",
      expectedOutcome: 'The Pit plan shows no required repairs and 5 min of optional ones',
      test: async ({ page }, testInfo) => {
        await page.goto('/race-control?view=spotter');
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await expect(pitPlan.getByText('Repairs: none · +5:00 optional')).toBeVisible({
          timeout: 60_000,
        });
        await expect(
          pitPlan.getByText(/^Missing:/),
          'The pit plan should have what it needs, fuel per lap included',
        ).toHaveCount(0, { timeout: 90_000 });
        await expect(page.locator('[data-dim]'), 'The telemetry should be fresh').toHaveCount(0);
        await scrollToTopOnPhone(pitPlan, testInfo);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/spotter-repairs-optional-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'spotter-repairs-optional');
      },
    },
    {
      action: 'The racing PC drives on with 10 min of required and 5 min of optional repairs',
      expectedOutcome: 'The Pit plan shows both',
      test: async ({ page }, testInfo) => {
        await driveWithRepairs(page, 600, 300);

        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await expect(pitPlan.getByText('Repairs: 10:00 · +5:00 optional')).toBeVisible({
          timeout: 60_000,
        });
        await expect(pitPlan.getByText(/^Missing:/)).toHaveCount(0, { timeout: 90_000 });
        await expect(page.locator('[data-dim]'), 'The telemetry should be fresh').toHaveCount(0);
        await scrollToTopOnPhone(pitPlan, testInfo);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/spotter-repairs-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'spotter-repairs');
      },
    },
  ],
};

suiteRunner(PitPlanRepairsScreenshotsSuite);
