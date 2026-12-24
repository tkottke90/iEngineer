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

// A tow with nothing to repair (Docs/Specs/tow-stop-kind.md). The car is towed to its stall and waits there longer than
// the repair threshold; the game reports no repair time, so the stay is a tow stop, not a repair, and the Incident panel
// shows the Tow tile and no Repair tile. Bathurst, in a context of the suite's own, as suite 010.
// It runs before 010 and 011 on purpose: an incident takes in the evidence within 10 minutes of its last, so a repair stop
// from either would join this tow's incident and put a Repair tile in it.

const race = SCHEDULES.liveOnPlan;
const VIEWPORT = { width: 1440, height: 900 };
/** The tow wait, over the threshold below. */
const TOW_S = 60;
const THRESHOLD_S = 50;

let drive: RunningDrive | undefined;
let context: BrowserContext | undefined;
let schedule: Page;
let scheduleId: number;

const incident = () => schedule.getByRole('region', { name: 'Incident', exact: true });
const tile = (label: string) =>
  incident()
    .getByRole('listitem')
    .filter({ hasText: new RegExp(`^${label}`) });

export const SpotterSeesATowWithNoRepairSuite: TestSuite = {
  id: 9,
  name: 'Spotter Sees A Tow With No Repair',
  purpose:
    "Verify that a tow with nothing to repair, waiting in the stall longer than the repair threshold, shows as a tow in the Schedule view's Incident panel and never as a repair",
  tag: [TAGS.UserWorkflow, TAGS.liveRace],
  afterAll: async () => {
    drive?.stop();
    await context?.close();
  },
  steps: [
    {
      action: `The car crashes on ${race.name} and is towed to its stall, with nothing to repair`,
      expectedOutcome:
        'The Incident panel shows the Tow tile as the phase under way, and no Repair tile',
      test: async ({ page }, testInfo) => {
        // The crash, 5 s stopped, then the tow wait, then 16 s out of the stall.
        testInfo.setTimeout(240_000);
        context = await page.context().browser()!.newContext({
          storageState: MAIN_USER.storageState,
          baseURL: testInfo.project.use.baseURL,
          viewport: VIEWPORT,
        });
        schedule = await context.newPage();
        await schedule.goto('/race-control?view=schedule');
        await chooseLiveSchedule(schedule, race.name);
        await expect(incident()).toHaveCount(0);

        scheduleId = await scheduleIdOf(page.request, race.name);
        await setRepairThreshold(page.request, scheduleId, THRESHOLD_S);
        const lapsBefore = lapsCompletedOf(await actualsOf(page.request, scheduleId));
        const { raceEnd } = await forecastOf(page.request, scheduleId);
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
          accidentKind: 'tow-no-repair',
          towS: TOW_S,
        });

        await expect(incident()).toBeVisible({ timeout: 60_000 });
        await expect(tile('Tow')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 });
        await expect(tile('Repair')).toHaveCount(0);
      },
    },
    {
      action: 'The car waits in its stall past the repair threshold',
      expectedOutcome:
        'The stop is a tow stop in the schedule, not a repair, and the Incident panel still has no Repair tile',
      test: async ({ page }, testInfo) => {
        // The stop is under way and has outlasted the threshold: by the old rule it would be a probable repair now.
        await expect
          .poll(
            async () => {
              const open = (await actualsOf(page.request, scheduleId)).stops.find(
                (s) => s.exitedAt === null,
              );
              return open ? open.durationS : 0;
            },
            { timeout: 90_000, intervals: [2_000] },
          )
          .toBeGreaterThan(THRESHOLD_S + 2);
        const open = (await actualsOf(page.request, scheduleId)).stops.find(
          (s) => s.exitedAt === null,
        )!;
        expect(open.kind).toBe('tow');
        expect(open.repair).toBeNull();
        await expect(incident()).toBeVisible();
        await expect(tile('Repair')).toHaveCount(0);
        await testInfo.attach('tow-no-repair-incident', {
          body: await schedule.screenshot({ animations: 'disabled', caret: 'hide' }),
          contentType: 'image/png',
        });
      },
    },
    {
      action: 'The car leaves its stall and rejoins the race',
      expectedOutcome:
        'The incident ends with no Repair tile ever shown, and the stop is recorded as a tow stop',
      test: async ({ page }) => {
        await expect(incident()).toHaveCount(0, { timeout: 120_000 });
        // The stop is recorded when the car leaves pit road, some seconds after the tow ends.
        await expect
          .poll(
            async () =>
              (await actualsOf(page.request, scheduleId)).stops.find(
                (s) => s.exitedAt !== null && s.durationS > THRESHOLD_S,
              )?.kind,
            { timeout: 60_000, intervals: [2_000] },
          )
          .toBe('tow');
        drive?.stop();
      },
    },
  ],
};

suiteRunner(SpotterSeesATowWithNoRepairSuite);
