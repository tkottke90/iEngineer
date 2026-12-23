import { expect, type Page } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { actualsOf, lapsCompletedOf, runningPeriodOf, scheduleIdOf } from '../Utilities/schedules';
import { driveLaps } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';

// Read in the first step and checked against in the next: the race as it stood before the new laps. Read from the
// race, not assumed, so the suite holds on a re-run against the same data (UI mode), which continues the race.
let scheduleId: number;
let runningSlot: number;
let lapsBefore: number;
let raceLapsBefore: number;

const slotRow = (page: Page) =>
  page
    .getByRole('list', { name: 'Forecast slots' })
    .getByRole('listitem', { name: `Slot ${runningSlot}`, exact: true });

export const LiveLapsReachTheViewSuite: TestSuite = {
  id: 2,
  name: 'Live Laps Reach The View',
  purpose:
    "Verify that laps the racing PC publishes during a race reach the team's open Schedule view without a reload, so the team follows the race from the page alone",
  tag: [TAGS.Functional, TAGS.Comprehensive, TAGS.liveRace],
  slow: 'The simulator drives two laps in real time',
  steps: [
    {
      action: "Open Race Control's Schedule view on the Live race",
      expectedOutcome: 'The running slot shows the laps driven in it so far',
      test: async ({ page }) => {
        scheduleId = await scheduleIdOf(page.request, SCHEDULES.live.name);
        const actuals = await actualsOf(page.request, scheduleId);
        const running = runningPeriodOf(actuals);
        runningSlot = running.slotNo;
        lapsBefore = running.laps;
        raceLapsBefore = lapsCompletedOf(actuals);

        await page.goto('/race-control?view=schedule');
        await chooseLiveSchedule(page, SCHEDULES.live.name);

        await expect(slotRow(page)).toContainText(`${lapsBefore} laps`);
      },
    },
    {
      action: "The team's racing PC sends the race's next two laps",
      expectedOutcome: "The server records both laps in the running driver's stint",
      test: async ({ page }) => {
        await driveLaps({
          subSession: SCHEDULES.live.sessionBase,
          carIdx: SCHEDULES.live.carIdx,
          driverId: SCHEDULES.live.inTheCarId,
          startLap: raceLapsBefore + 1,
          laps: 2,
          lapTimeS: SCHEDULES.live.lapTimeS,
        });

        await expect
          .poll(async () => runningPeriodOf(await actualsOf(page.request, scheduleId)).laps, {
            message: 'The running period should count the two new laps',
            timeout: 15_000,
          })
          .toBe(lapsBefore + 2);
      },
    },
    {
      action: 'Watch the running slot, without reloading the page',
      expectedOutcome: 'It shows the two new laps',
      test: async ({ page }) => {
        // The server pushes a schedule's changes at most every 5 s.
        await expect(slotRow(page), 'The open page should update by itself').toContainText(
          `${lapsBefore + 2} laps`,
          { timeout: 15_000 },
        );
      },
    },
  ],
};

suiteRunner(LiveLapsReachTheViewSuite);
