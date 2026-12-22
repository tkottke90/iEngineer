import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { capture, scrollToTopOnPhone } from '../Utilities/screenshots';
import { actualsOf, forecastOf, lapsCompletedOf, scheduleIdOf } from '../Utilities/schedules';
import { startDrive, type RunningDrive } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';

// Started in the first step and stopped after the suite, pass or fail, so no simulator is left publishing.
let drive: RunningDrive | undefined;

export const SpotterScreenshotsSuite: TestSuite = {
  id: 5,
  name: 'Spotter Screenshots',
  purpose:
    "Show Race Control's Spotter mid-race: where every car is, the battle ahead and behind, the order, the pit plan and the race's events as they happen, then the team's laps stint by stint, and the Driver view",
  tag: [TAGS.screenshots],
  slow: 'The simulator drives laps while the view fills',
  afterAll: () => drive?.stop(),
  steps: [
    {
      action: "The team's racing PC drives the Live race on, in a field of 20",
      expectedOutcome: "The simulator is publishing from the race's next lap",
      test: async ({ page }) => {
        // Read from the race, not the fixture: the desktop run has already driven it on when the phone run starts.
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
          // The session bar's time left then matches the race's, not a fresh 12 h.
          raceTimeLeftS: (Date.parse(raceEnd.at) - Date.now()) / 1000,
          // Enough for the pit plan and the events to fill before the shot; the suite stops it after.
          laps: 12,
          lapTimeS: SCHEDULES.live.lapTimeS,
          // Car 12 is P13 of 20: cars ahead and behind.
          cars: 20,
          speed: 10,
          rivalPits: true,
          yellowLap: 2,
          incidentLap: 3,
          tank: 104,
          fuel: 70,
          burn: 3.1,
        });
      },
    },
    {
      action: "Open Race Control's Spotter view",
      expectedOutcome:
        'Ahead / Behind, the Pit plan and the Events feed are filled in from fresh telemetry',
      test: async ({ page }) => {
        await page.goto('/race-control?view=spotter');
        // Without a pick the Spotter follows the oldest bound session, which is the other Live race.
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        await expect(page.getByRole('region', { name: 'Ahead / Behind' })).toBeVisible({
          timeout: 30_000,
        });
        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await expect(pitPlan).toBeVisible();
        await expect(
          pitPlan.getByText(/^Missing:/),
          'The pit plan should have what it needs, fuel per lap included',
        ).toHaveCount(0, { timeout: 90_000 });
        // Rival c pits after the c + 2nd lap driven, one a lap at this speed's 12.5 s laps.
        await expect
          .poll(
            () =>
              page
                .getByRole('list', { name: 'Race events, newest first' })
                .getByRole('listitem')
                .count(),
            { message: 'The Events feed should hold several events', timeout: 60_000 },
          )
          .toBeGreaterThanOrEqual(5);
        await expect(page.locator('[data-dim]'), 'The telemetry should be fresh').toHaveCount(0);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/spotter-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'spotter');
      },
    },
    {
      action: "Choose the Pit plan's Laps tab",
      expectedOutcome:
        "Tom's stint is open with the laps just driven, above the earlier stints and each driver's averages",
      test: async ({ page }, testInfo) => {
        const pitPlan = page.getByRole('region', { name: 'Pit plan' });
        await pitPlan.getByRole('tab', { name: 'Laps' }).click();
        await scrollToTopOnPhone(pitPlan, testInfo);

        const running = pitPlan.locator('details', {
          hasText: `Stint 4 · ${SCHEDULES.live.inTheCar}`,
        });
        // The fixture seeds six of Tom's laps; more are the drive's.
        await expect
          .poll(() => running.getByRole('rowheader').count(), {
            message: "Tom's stint should hold the laps the drive has completed",
            timeout: 60_000,
          })
          .toBeGreaterThan(6);
        await expect(
          pitPlan.locator('details', { hasText: 'Stint 1 · Jordan Hayes' }),
          'The earlier stints should be listed',
        ).toBeAttached();
      },
    },
    {
      action: 'Take the screenshot of the laps',
      expectedOutcome: 'Docs/screenshots/spotter-laps-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'spotter-laps');
      },
    },
    {
      action: "Switch to Race Control's Driver view",
      expectedOutcome:
        'Position, delta, fuel with its tank gauge and last lap, and pit in show from fresh telemetry',
      test: async ({ page }) => {
        await page
          .getByRole('group', { name: 'View' })
          .getByRole('button', { name: 'Driver' })
          .click();

        const fuel = page.getByRole('region', { name: 'Fuel', exact: true });
        await expect(fuel.getByRole('meter'), 'The tank gauge should show').toBeVisible();
        await expect(fuel, 'The last lap should show beside the average').toContainText(/last \d/i);
        await expect(page.locator('[data-dim]'), 'The telemetry should be fresh').toHaveCount(0);
      },
    },
    {
      action: 'Take the screenshot of the Driver view',
      expectedOutcome: 'Docs/screenshots/driver-<desktop|phone>.png is written',
      test: async ({ page }, testInfo) => {
        // The Spotter's steps left a phone scrolled to the Pit plan: bring the readouts back to the top.
        await scrollToTopOnPhone(
          page.getByRole('region', { name: 'Position', exact: true }),
          testInfo,
        );
        await capture(page, testInfo, 'driver');
      },
    },
  ],
};

suiteRunner(SpotterScreenshotsSuite);
