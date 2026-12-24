import path from 'node:path';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { SCHEDULES } from '../Fixtures';
import { chooseLiveSchedule } from '../Utilities/race-control';
import {
  actualsOf,
  forecastOf,
  lapsCompletedOf,
  scheduleIdOf,
  setRepairThreshold,
} from '../Utilities/schedules';
import { startDrive, type RunningDrive } from '../Utilities/simulator';
import { TAGS } from '../Utilities/tags';
import { MAIN_USER } from '../Utilities/users';

// A team member watches Race Control while the car crashes, is towed and repaired (Docs/Specs/schedule-incident-panel.md
// §3). Bathurst, not Sebring: the repair stop ends the running stint suite 008 reads on Sebring. Two pages watch at
// once, the Schedule view and the Spotter, in a context of the suite's own, so `E2E_RECORD=1` can film both without
// the runner's pause before every step.

const race = SCHEDULES.liveOnPlan;
const recording = process.env.E2E_RECORD === '1';
const RECORDINGS = path.join(import.meta.dirname, '..', '..', 'e2e-recordings');
const VIEWPORT = { width: 1440, height: 900 };
/** The accident's phases (the simulator's defaults: stopped 5 s, tow 20 s), and the slack for a push to reach the page. */
const PHASE_MS = 30_000;

let drive: RunningDrive | undefined;
let context: BrowserContext | undefined;
let schedule: Page;
let spotter: Page;
/** The incidents already marked on the chart when the suite starts: a re-run on the same data (UI mode) has some. */
let markedBefore = 0;

const incident = () => schedule.getByRole('region', { name: 'Incident', exact: true });
const tile = (label: string) =>
  incident()
    .getByRole('listitem')
    .filter({ hasText: new RegExp(`^${label}`) });
/** The incidents marked on Plan vs forecast's forecast row. */
const incidentMark = () =>
  schedule
    .getByRole('region', { name: 'Plan vs forecast', exact: true })
    .locator('[data-incident][data-row="forecast"]');
/** Where the cursor stands against the incident's mark, in chart units. */
const cursorAgainstMark = () =>
  schedule
    .getByRole('region', { name: 'Plan vs forecast', exact: true })
    .locator('svg')
    .evaluate((svg) => {
      // The newest incident is the last on the row; earlier runs on the same data leave older ones before it.
      const mark = [...svg.querySelectorAll('[data-incident] rect')].at(-1)!;
      return {
        from: Number(mark.getAttribute('x')),
        to: Number(mark.getAttribute('x')) + Number(mark.getAttribute('width')),
        cursor: Number(svg.querySelector('[data-now]')!.getAttribute('x1')),
      };
    });
/** The forecast row's blocks, left to right, as [left, right] in chart units. */
const forecastRow = () =>
  schedule
    .getByRole('region', { name: 'Plan vs forecast', exact: true })
    .locator('svg')
    .evaluate((svg) =>
      [...svg.querySelectorAll('[data-row="forecast"]')]
        .map((g) => {
          const r = g.querySelector('rect')!;
          const x = Number(r.getAttribute('x'));
          return [x, x + Number(r.getAttribute('width'))] as [number, number];
        })
        .sort((a, b) => a[0] - b[0]),
    );
/** Our car's row in the Spotter's Around us, with its status. */
const ourCar = () =>
  spotter.getByRole('region', { name: 'Around us', exact: true }).locator('tr[data-us]');

export const SpotterSeesAnAccidentSuite: TestSuite = {
  id: 10,
  name: 'Spotter Sees An Accident',
  purpose:
    "Verify that a team member watching Race Control sees the team's car crash, be towed and be repaired, phase by phase, in the Schedule view's Incident panel and on the Spotter",
  tag: [TAGS.UserWorkflow, TAGS.liveRace],
  afterAll: async () => {
    drive?.stop();
    await context?.close();
  },
  steps: [
    {
      action: `Open Race Control's Schedule view and its Spotter view on ${race.name}`,
      expectedOutcome: 'The race is on plan: Now and Next show, and no incident',
      test: async ({ page }, testInfo) => {
        // The accident plays out at real time: about two minutes with the drive before it.
        testInfo.setTimeout(240_000);
        context = await page
          .context()
          .browser()!
          .newContext({
            storageState: MAIN_USER.storageState,
            baseURL: testInfo.project.use.baseURL,
            viewport: VIEWPORT,
            ...(recording
              ? { recordVideo: { dir: testInfo.outputPath('videos'), size: VIEWPORT } }
              : {}),
          });
        schedule = await context.newPage();
        spotter = await context.newPage();

        await schedule.goto('/race-control?view=schedule');
        await chooseLiveSchedule(schedule, race.name);
        await expect(schedule.getByRole('region', { name: 'Now', exact: true })).toBeVisible();
        await expect(incident()).toHaveCount(0);
        await expect(
          schedule.getByRole('region', { name: 'Plan vs forecast', exact: true }),
        ).toBeVisible();
        markedBefore = await incidentMark().count();

        await spotter.goto('/race-control?view=spotter');
        await chooseLiveSchedule(spotter, race.name);
      },
    },
    {
      action: 'The car crashes: +4 incidents, and it stops off the track',
      expectedOutcome:
        "The Spotter marks our car off track, and the Incident panel takes Now and Next's place, naming the driver",
      test: async ({ page }) => {
        const id = await scheduleIdOf(page.request, race.name);
        // The game's repair time (60 s) is over 50 s, so the stop counts as a repair; Bathurst's routine stops (40 to 48 s)
        // stay routine. The stop itself is longer: the car is in its stall for the tow wait as well.
        await setRepairThreshold(page.request, id, 50);
        const lapsBefore = lapsCompletedOf(await actualsOf(page.request, id));
        const { raceEnd } = await forecastOf(page.request, id);
        drive = startDrive({
          subSession: race.sessionBase,
          carIdx: race.carIdx,
          driverId: race.inTheCarId,
          driverName: race.inTheCar,
          // Its own racing PC, as suite 004 drives this race.
          clientId: 'e2e-racing-pc-bathurst',
          carNumber: race.carNumber,
          startLap: lapsBefore + 1,
          raceTimeLeftS: (Date.parse(raceEnd.at) - Date.now()) / 1000,
          // At real speed, so the laps add no drift from the plan; the suite stops it once the car is back.
          laps: 3,
          lapTimeS: race.lapTimeS,
          speed: 1,
          accidentLap: 1,
          accidentPct: 0.1,
          repairS: 60,
        });

        // Off track lasts the 5 s the car sits stopped: watch both pages at once.
        await Promise.all([
          expect(ourCar(), 'Our car should be off track or stopped').toContainText(/OFF|STP/, {
            timeout: 15_000,
          }),
          expect(incident()).toBeVisible({ timeout: PHASE_MS }),
        ]);
        await expect(incident().getByRole('heading')).toContainText(race.inTheCar);
        await expect(tile('Incident detected')).toContainText('Incident count rose');
        await expect(schedule.getByRole('region', { name: 'Now', exact: true })).toHaveCount(0);
      },
    },
    {
      action: 'The car is towed',
      expectedOutcome:
        'The Tow tile is the phase under way, the forecast row is hatched red from the crash, and the Spotter marks our car TOW',
      test: async () => {
        // iRacing puts the car straight into its stall (surface 1) with the tow time counting down there. The Spotter
        // reads that from the field arrays, as it would for any car (Docs/Specs/inferred-tow-detection.md): TOW from the
        // arrival until the car leaves the stall. The confirmed tow, from `PlayerCarTowTime`, is what the Tow tile shows.
        await Promise.all([
          expect(ourCar()).toContainText('TOW', { timeout: PHASE_MS }),
          expect(tile('Tow')).toHaveAttribute('aria-current', 'step', { timeout: PHASE_MS }),
        ]);
        await expect(incidentMark()).toHaveCount(markedBefore + 1);
        // The cursor stands in the incident, or on its leading edge while no return is expected: never at its back
        // (Docs/Specs/schedule-incident-panel.md §7, §8). The block is to scale, so allow a unit for the line's width.
        const { from, to, cursor } = await cursorAgainstMark();
        expect(cursor, 'The cursor should not be before the incident').toBeGreaterThan(from);
        expect(cursor, 'The cursor should not be past the incident').toBeLessThanOrEqual(to + 1);
        await expect(
          schedule
            .getByRole('region', { name: 'Plan vs forecast', exact: true })
            .locator('[data-now-label]'),
        ).toContainText(/^Now \d{1,2}:\d{2}/);
      },
    },
    {
      action: 'The car is repaired in its pit stall',
      expectedOutcome:
        "The Repair tile is under way with the game's time left, Back on track gives an expected time, the race stays on plan, and the Spotter still marks our car TOW",
      test: async () => {
        // The repair starts when the tow ends, with the car still in its stall: the Repair tile, not the Spotter's TOW,
        // tells the phases apart. The Spotter reads PIT once the car leaves the stall.
        await expect(tile('Repair')).toHaveAttribute('aria-current', 'step', { timeout: PHASE_MS });
        await expect(ourCar()).toContainText('TOW');
        await expect(tile('Repair')).toContainText("left, from the game's repair time");
        await expect(tile('Back on track')).toContainText('~');
        // The stop holds Jordan's slot open: the next slot does not start at the pit entry.
        await expect(schedule.getByRole('region', { name: 'Race state' })).toContainText('On plan');
      },
    },
    {
      action: 'The car rejoins the race',
      expectedOutcome:
        'The incident has ended under the threshold, so the race stays on plan and Now and Next come back; the forecast row keeps the incident marked',
      test: async () => {
        // The car leaves its stall and drives down pit road (16 s) after the repair.
        await expect(incident()).toHaveCount(0, { timeout: 120_000 });
        await expect(schedule.getByRole('region', { name: 'Now', exact: true })).toBeVisible();
        await expect(incidentMark()).toHaveCount(markedBefore + 1);
        // The incident is a block in the row's sequence, with the slot cut around it: nothing overlaps.
        const row = await forecastRow();
        row
          .slice(1)
          .forEach((block, i) =>
            expect(
              block[0],
              'No two blocks of the forecast row should overlap',
            ).toBeGreaterThanOrEqual(row[i]![1] - 0.01),
          );
        drive?.stop();

        if (!recording) return;
        // A page's video is written once the page closes.
        for (const [page, name] of [
          [schedule, 'accident-schedule-view.webm'],
          [spotter, 'accident-spotter-view.webm'],
        ] as const) {
          await page.close();
          await page.video()!.saveAs(path.join(RECORDINGS, name));
        }
      },
    },
  ],
};

suiteRunner(SpotterSeesAnAccidentSuite);
