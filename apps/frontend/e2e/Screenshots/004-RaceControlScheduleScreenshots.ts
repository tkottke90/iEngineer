import { expect, test } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import { capture, isPhone } from '../Utilities/screenshots';
import { actualsOf, forecastOf, lapsCompletedOf, scheduleIdOf } from '../Utilities/schedules';
import { resetServerClock } from '../Utilities/clock';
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
  afterAll: async () => {
    drive?.stop();
    // The last step moves the server's clock: put it back for the suites that follow.
    await resetServerClock();
  },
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
    {
      action: `${SCHEDULES.liveOnPlan.inTheCar} crashes and is towed to the stall for a 30 min repair; the clocks skip to 12:43 of it left`,
      expectedOutcome:
        'The race is off plan: the repair block is half the incident, the cursor stands in it, the later slots are pushed back by it, and the way to adjust that does nothing is the default',
      test: async ({ page }) => {
        // About a minute of real time (the crash, the tow, the first seconds in the stall), then the skip.
        test.setTimeout(240_000);
        const race = SCHEDULES.liveOnPlan;
        drive?.stop();
        // Installed before the page loads, so the browser's clock can move with the server's.
        await page.clock.install({ time: new Date() });
        await page.goto('/race-control?view=schedule');
        await chooseLiveSchedule(page, race.name);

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
          repairS: 30 * 60,
          // 20 s into the repair, 12:43 of it is left; the server's clock skips the time between.
          skipAfterS: 20,
          skipLeftS: 12 * 60 + 43,
        });
        const skippedMs = await Promise.race([
          drive.skipped,
          drive.finished.then(() =>
            Promise.reject(new Error('The simulator ended before it skipped')),
          ),
        ]);
        await page.clock.fastForward(skippedMs);

        const card = page.getByRole('region', { name: 'Incident', exact: true });
        const repair = card.getByRole('listitem').filter({ hasText: /^Repair/ });
        await expect(repair).toHaveAttribute('aria-current', 'step', { timeout: 30_000 });
        // The page learns of the skip on the server's next push, at most every 5 s.
        await expect(repair).toContainText(/12:\d\d left/, { timeout: 20_000 });
        await expect(page.getByText('Off plan', { exact: true })).toBeVisible();
        // Nothing is applied: the forecast shown is the default one, which only pushes the slots by the repair.
        await expect(page.getByRole('region', { name: 'Ways to adjust' })).toContainText(
          /default/i,
        );

        // The cursor is in the repair block, about half way along it: 17 of its 30 minutes have gone.
        const { from, to, cursor } = await page
          .getByRole('region', { name: 'Plan vs forecast', exact: true })
          .locator('svg')
          .evaluate((svg) => {
            const mark = [...svg.querySelectorAll('[data-incident] rect')].at(-1)!;
            const x = Number(mark.getAttribute('x'));
            return {
              from: x,
              to: x + Number(mark.getAttribute('width')),
              cursor: Number(svg.querySelector('[data-now]')!.getAttribute('x1')),
            };
          });
        const along = (cursor - from) / (to - from);
        expect(along, 'The cursor should be in the repair block').toBeGreaterThan(0);
        expect(along, 'The cursor should be in the repair block').toBeLessThan(1);
        expect(along, 'The cursor should be about half way along the repair').toBeGreaterThan(0.4);
        expect(along, 'The cursor should be about half way along the repair').toBeLessThan(0.75);
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/race-control-schedule-repair-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'race-control-schedule-repair');
      },
    },
    {
      action: 'Choose the alternative way to adjust: use the repair for the driver change',
      expectedOutcome:
        'The default was the one selected; now the alternative is: its card has the green border and fill and its Preview key is the green one, and the default card is plain',
      test: async ({ page }) => {
        const ways = page.getByRole('region', { name: 'Ways to adjust' });
        const radio = (title: string) =>
          ways.getByRole('article', { name: title }).getByRole('radio', { name: 'Preview' });
        // A radio group: one is always selected, the default at first.
        await expect(radio('Keep Jordan Hayes in the car')).toBeChecked();
        await radio('Use the repair for the driver change').click();
        await expect(radio('Use the repair for the driver change')).toBeChecked();
        await expect(radio('Keep Jordan Hayes in the car')).not.toBeChecked();

        // The forecast row is the alternative's: the repair is followed at once by the next driver's block, and the
        // rest of the running driver's slot is gone (Docs/Specs/schedule-incident-panel.md §10).
        const bars = page.getByRole('region', { name: 'Plan vs forecast', exact: true });
        await expect(bars.locator('svg')).toContainText('Preview');
        const { gap, drivers } = await bars.locator('svg').evaluate((svg) => {
          const blocks = [...svg.querySelectorAll('[data-row="forecast"]')].map((g) => {
            const r = g.querySelector('rect')!;
            const x = Number(r.getAttribute('x'));
            return {
              incident: g.hasAttribute('data-incident'),
              left: x,
              right: x + Number(r.getAttribute('width')),
              // The title names the slot and its driver, whatever the block's width leaves room to label.
              title: g.querySelector('title')?.textContent ?? '',
            };
          });
          const at = blocks.findIndex((b) => b.incident);
          return {
            // The incident's right edge to the next block's left: just the one-unit inset.
            gap: blocks[at + 1]!.left - blocks[at]!.right,
            drivers: [blocks[at - 1]!.title, blocks[at + 1]!.title],
          };
        });
        expect(gap, 'The next block should start straight after the incident').toBeLessThan(3);
        expect(drivers[0], "The incident is in the running driver's slot").toContain(
          SCHEDULES.liveOnPlan.inTheCar,
        );
        expect(drivers[1], "The next driver's block should follow it").not.toContain(
          SCHEDULES.liveOnPlan.inTheCar,
        );
        // The bars and the cards in one shot.
        await bars.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      },
    },
    {
      action: 'Take the screenshot',
      expectedOutcome: 'Docs/screenshots/race-control-schedule-preview-desktop.png is written',
      test: async ({ page }, testInfo) => {
        await capture(page, testInfo, 'race-control-schedule-preview');
      },
    },
  ],
};

suiteRunner(RaceControlScheduleScreenshotsSuite);
