import { expect, type BrowserContext, type Page } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { actualsOf, forecastOf, lapsCompletedOf, scheduleIdOf } from '../Utilities/schedules';
import { startDrive, type RunningDrive } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';
import { MAIN_USER } from '../Utilities/users';

// The driver leaves the car in the middle of a repair, and the team keeps seeing what is left of it
// (Docs/Specs/hold-repair-time.md). The simulator plays what iRacing sent in the staged runs: the repair time only
// appears in the stall, and the Car-scope fields (the repair time among them) stop when the driver is out of the car.
// Bathurst, in a context of the suite's own, as suite 010.

const race = SCHEDULES.liveOnPlan;
const VIEWPORT = { width: 1440, height: 900 };

let drive: RunningDrive | undefined;
let context: BrowserContext | undefined;
let spotter: Page;

const pitPlan = () => spotter.getByRole('region', { name: 'Pit plan' });
const events = () => spotter.getByRole('list', { name: 'Race events, newest first' });

export const SpotterHoldsARepairTimeSuite: TestSuite = {
  id: 11,
  name: 'Spotter Holds A Repair Time',
  purpose:
    'Verify that when the driver leaves the car during a repair, Race Control keeps showing what is left of it, marked as an estimate, that a spotter can clear it, and that it comes back when the game reports it again',
  tag: [TAGS.UserWorkflow, TAGS.liveRace],
  afterAll: async () => {
    drive?.stop();
    await context?.close();
  },
  steps: [
    {
      action: `The car crashes and is towed on ${race.name}, and the repair starts`,
      expectedOutcome:
        "The Pit plan shows the game's repair time counting down, not marked as an estimate",
      test: async ({ page }, testInfo) => {
        // The repair starts about 37 s in (the crash, 5 s stopped, a 20 s tow) and the driver leaves at 52 s.
        testInfo.setTimeout(300_000);
        context = await page.context().browser()!.newContext({
          storageState: MAIN_USER.storageState,
          baseURL: testInfo.project.use.baseURL,
          viewport: VIEWPORT,
        });
        spotter = await context.newPage();
        await spotter.goto('/race-control?view=spotter');
        await chooseLiveSchedule(spotter, race.name);

        const id = await scheduleIdOf(page.request, race.name);
        const lapsBefore = lapsCompletedOf(await actualsOf(page.request, id));
        const { raceEnd } = await forecastOf(page.request, id);
        drive = startDrive({
          subSession: race.sessionBase,
          carIdx: race.carIdx,
          driverId: race.inTheCarId,
          driverName: race.inTheCar,
          clientId: 'e2e-racing-pc-bathurst',
          carNumber: race.carNumber,
          startLap: lapsBefore + 1,
          raceTimeLeftS: (Date.parse(raceEnd.at) - Date.now()) / 1000,
          laps: 3,
          lapTimeS: race.lapTimeS,
          speed: 1,
          accidentLap: 1,
          accidentPct: 0.1,
          // A 90 s repair from 25 s after the crash, with the driver out of the car from 40 s to 80 s into it.
          repairS: 90,
          leaveCarAt: 40,
          leaveCarS: 40,
        });

        await expect(pitPlan()).toContainText(/Repairs: (\d+:\d\d|\d+ s)/, { timeout: 90_000 });
        await expect(pitPlan()).not.toContainText('estimated');
      },
    },
    {
      action: 'The driver leaves the car with the repair still under way',
      expectedOutcome:
        'The Pit plan still gives the repair time, counted down and marked as an estimate with when it was last seen',
      test: async () => {
        await expect(pitPlan()).toContainText(
          /Repairs: ~(\d+:\d\d|\d+ s).*\(estimated, last seen/,
          {
            timeout: 60_000,
          },
        );
        await expect(pitPlan().getByRole('button', { name: 'Clear', exact: true })).toBeVisible();
      },
    },
    {
      action: 'The spotter knows the repair was done, and clears the repair time',
      expectedOutcome:
        'The Pit plan asks first; once confirmed the held time is gone, and the Events feed says who cleared it and what was left',
      test: async () => {
        await pitPlan().getByRole('button', { name: 'Clear', exact: true }).click();
        await expect(pitPlan()).toContainText(/Clear about .* of repairs\?/);
        await pitPlan()
          .getByRole('group', { name: 'Clear the held repair time' })
          .getByRole('button', { name: 'Clear', exact: true })
          .click();

        await expect(pitPlan()).not.toContainText('estimated', { timeout: 15_000 });
        await expect(events()).toContainText(/cleared the repair time \(about .* left\)/, {
          timeout: 15_000,
        });
      },
    },
    {
      action: 'The driver gets back in the car, and the game reports the repair time again',
      expectedOutcome:
        'The repair time is back as the game gives it, with no estimate and nothing to clear: it did not wait for a new incident',
      test: async () => {
        await expect(pitPlan()).toContainText(/Repairs: (\d+:\d\d|\d+ s)/, { timeout: 90_000 });
        await expect(pitPlan()).not.toContainText('estimated');
        await expect(pitPlan().getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0);
        drive?.stop();
      },
    },
  ],
};

suiteRunner(SpotterHoldsARepairTimeSuite);
