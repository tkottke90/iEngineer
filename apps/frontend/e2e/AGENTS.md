# iEngineer Frontend E2E Tests

End-to-end tests drive the built app in a real browser with Playwright, against a running server. They follow the end-to-end part of [A Testing Philosophy](https://tdkottke.com/blog/002-testing/), and the developer tests (Vitest, next to the code in `src/`) cover the rest. An e2e suite checks the **expected path** through a task. It does not cover every case: an edge case belongs in a developer test.

## Directory Structure

```sh
e2e/
├── AGENTS.md        // YOU ARE HERE
├── .env.example     // Copy to .env: test credentials and target stack, per environment
├── Environment      // The e2e server's setup
│   ├── config.template.yaml
│   └── fake-github.ts   // Stands in for GitHub: the Release the Get client page downloads from
├── Fixtures         // Example data records used for testing
│   ├── database.sql // The e2e database's data
│   └── <record>.ts  // The same records, as the suites refer to them (client-release.ts: the fake's installers)
├── Functional       // Testing Non-User Workflows and Automations
│   └── NNN-<Name>.ts
├── Screenshots      // Suites that take the images in Docs/screenshots/ (npm run e2e:screenshots)
│   └── NNN-<Name>.ts
├── UserWorkflow     // Testing User Workflows
│   └── NNN-<Name>.ts
└── Utilities        // Utility functions for testing
    ├── auth.setup.ts    // Signs the test users in before the suites run
    ├── auth.teardown.ts // Signs them out after
    ├── schedules.ts     // The schedule API, for setup and state checks
    ├── race-control.ts  // Picks the Live race Race Control shows (the main user is in two)
    ├── screenshots.ts   // Writes a screenshot suite's image to Docs/screenshots/
    ├── simulator.ts     // A racing PC: publishes telemetry through scripts/simulate-session.mjs
    ├── tags.ts
    └── users.ts         // The test accounts
```

A suite file is named after its suite: `NNN` is the suite's `id`, zero-padded, and `<Name>` is its `name` in PascalCase (`001-FileUpload.ts` holds suite 1, "File Upload").

## Running

`npm run e2e` in `apps/frontend` (Playwright's own flags pass after `--`, e.g. `npm run e2e -- --grep @smoke --project phone`). `npm run e2e:ui` opens Playwright's UI mode, to run, watch and step through suites locally:

- It seeds and starts the servers once, when it opens. Re-runs inside it share that data, so restart it for a clean seed after a suite that changes data.
- It records a trace of every test, the sign-in included, whatever the config says. Those traces stay on your machine.
- It lists every suite: it sets `E2E_SCREENSHOTS=1`, so the `screenshots` and `screenshots-phone` projects are there, and `E2E_RECORD=1`, so suite 010 films its two views to `e2e-recordings/`. Running a screenshot suite rewrites its images in `Docs/screenshots/`, as `npm run e2e:screenshots` does. With the screenshot projects on, a run uses one worker.
- Its data is seeded once, so a screenshot suite run after a suite that drove the same race shows that race's changes (after suite 010, Bathurst has an incident). Restart it before taking images to commit.

The settings are in `../playwright.config.ts`:

- Each run gets its own stack beside the dev one: the API server on :3100 and Vite on :5174, the `iracing_engineer_e2e` database and the `e2e` Redis prefix. Before the API server starts, `scripts/e2e-prepare.mjs` renders its config (`Environment/config.template.yaml`, through `scripts/render-config.mjs`), re-creates and migrates the database, loads the fixture and writes the Live race's Redis checkpoint. Every run starts from the same data, whatever the last one changed. `npm run e2e:prepare` does the same by hand.
- No suite reaches the real GitHub. A fake one (`Environment/fake-github.ts`) runs on :3199 beside the servers, and the API server asks it through `GITHUB_API_URL`. It serves the Release of any version with the installers in `Fixtures/client-release.ts`. With `E2E_BASE_URL` nothing is started, so that stack's server asks whatever GitHub it is set to.
- Redis and PostgreSQL must be up first (the dev containers: `docker compose -f infra/docker-compose.yml up -d redis postgres`). The dev server and its database are never touched.
- `E2E_BASE_URL` points the suites at a running stack instead: nothing is started or seeded.
- Every suite runs in two projects, `desktop` and `phone` (390 × 844, touch), except Functional suites: they check a mechanism, not a layout, so they run once, on `desktop`, and two runs never act on the same data at once. Both skip `TAGS.screenshots` suites.
- Suites tagged `TAGS.liveRace` drive a Live race with the simulator (002 drives Sebring; 010 crashes Bathurst's car; 011 has its driver leave the car mid-repair). They run only in the `live-race` project: desktop, one worker, so two never publish the same car at once. `desktop` and `phone` depend on it, so it runs first: the Spotter suite reads the race 002 drives, and on a stack nothing has published to it shows only Stale.
- `npm run e2e:screenshots` runs the `TAGS.screenshots` suites and rewrites the images in `Docs/screenshots/` (design: `Docs/Specs/e2e-screenshots.md`). Their projects, `screenshots` (1440 × 900 at 2×) and `screenshots-phone`, exist only when `E2E_SCREENSHOTS=1` is set, so CI and a plain `npm run e2e` never run them. A screenshot run uses one worker, because both projects drive the Live race with the simulator. `npm run e2e:screenshots -- --grep "Race Control Schedule"` runs one suite, and rewrites only its images. Look at the images before committing them.
- Credentials, the OIDC client and `E2E_USER_SUB` come from `e2e/.env` (copy `.env.example`), one per environment.
- The API server loads `Environment/clock.mjs` (`NODE_OPTIONS --import`, in the config's webServer command): `Date` there can be moved forward through a control port (E2E_CLOCK_PORT [3198]: `POST /skip?ms=N`, `POST /reset`). A simulator drive with `skipAfterS` skips ahead in a repair and moves the server's clock by the same time, so a half hour repair can be shown mid-way without waiting (suite 004's last step; the suite moves the browser's with `page.clock.fastForward` and puts the server's back in `afterAll`). Only a stack Playwright started has it: with `E2E_BASE_URL` there is no control, and the step fails.
- `npm run e2e:record` runs suite 010 (Spotter Sees An Accident) with `E2E_RECORD=1`: it films the Schedule view and the Spotter as the car crashes, is towed and repaired, and saves `accident-schedule-view.webm` and `accident-spotter-view.webm` to `e2e-recordings/` (gitignored, local only). The suite records from a browser context of its own, so the runner's pause before every step stays off.
- Video is off unless a suite sets `recordVideo`. A failing run keeps its trace in `test-results/`, and the HTML report goes to `playwright-report/` (`npx playwright show-report`).

## Signing in

Every suite starts signed in as the main test user. The server checks each request's session tokens against the OIDC provider (Authentik), so a session cannot be made up: each environment needs a real test account in its provider, with MFA off. The app creates its own user record at that account's first sign-in.

- The `setup` project (`Utilities/auth.setup.ts`) runs first. It signs each user in `Utilities/users.ts` in through the provider's login page and saves the cookies to `e2e/.auth/<name>.json`. Its `teardown` project (`Utilities/auth.teardown.ts`) signs each one out after the suites, which revokes the session at the provider, and deletes the file.
- Both record no trace or screenshot: they handle the password and live tokens. `e2e/.auth/` is git-ignored.
- The fixture's main user is the test account (`E2E_USER_SUB`): its first sign-in finds that row, so the seeded schedules are its own.
- To add an account, add it to `TEST_USERS` with its own variable prefix (`E2E_OWNER_USERNAME`, …) and to `.env.example`. A suite that runs as another user, or signed out, sets it once at the top of its file: `test.use({ storageState: OTHER_USER.storageState })`, or `{ cookies: [], origins: [] }` for signed out.

## Writing Tests

Tests are written as a `TestSuite` from `@tkottke90/playwrite-test-runner`. Its docs are in `node_modules/@tkottke90/playwrite-test-runner/docs/` (`TestSuite.md`, `TestStep.md`, `Tags.md`, `VideoControl.md`).

```ts
// Filename: UserWorkflow/001-FileUpload.ts
import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { TAGS } from '../Utilities/tags';

export const FileUploadSuite: TestSuite = {
  id: 1,
  name: 'File Upload',
  purpose: 'Verify that a user can upload a document via the UI',
  tag: [TAGS.UserWorkflow, TAGS.Smoke],
  steps: [
    {
      action: 'Go to the upload page',
      expectedOutcome: 'The page loads and the upload form is visible',
      test: async ({ page }) => {
        await page.goto('/upload');

        await expect(page.getByRole('form'), 'The upload form should be visible').toBeVisible();
      },
    },
  ],
};

suiteRunner(FileUploadSuite);
```

- **One suite per file, one `suiteRunner()` call per file.** The runner registers the suite's hooks and video setting at the top of the file, so a second suite in the same file would take on the first one's.
- A suite becomes one Playwright test, and its steps run in order on one shared `page`. A step can rely on the state the step before it left.
- `purpose` says what value the suite protects, not what it clicks. A reader of the report should know why the suite exists from it alone.
- `test` is `async` and awaits every Playwright call and every `expect`. An un-awaited assertion passes without checking anything.

Each Suite should have a single focus around a task the user needs to complete (User Workflow) or a mechanism the application performs (Functional).

### Test Types

Ask one question of the suite as a whole: **is a person clicking, typing or navigating to make this happen?**

- **Yes: User Workflow** (`TAGS.UserWorkflow`, `UserWorkflow/`). The suite follows a user through one task, such as signing up for a slot or applying a way to adjust. It codifies the check a developer does by hand when building the feature.
  - Phrase each `action` as an instruction to a human tester ("Click Apply on the first way to adjust"), never as code ("trigger click on `#apply`").
  - Each step has one action and one expected outcome.
  - Test what the user sees: "the slot shows the new driver", not "setPosition was called".
- **No: Functional** (`TAGS.Functional`, `Functional/`). Something other than a person drives the result: a socket push, a server job, the hub publishing a race update. The page may still be where the result is checked. These suites usually need more setup, because the test has to cause the trigger itself.
  - Verify the actual state change beyond the UI: read it back through the server's API (`Utilities/schedules.ts`).
  - Race data comes from a racing PC: `Utilities/simulator.ts` publishes it in the client's wire format, as the trigger. `Functional/002-LiveLapsReachTheView.ts` is the example: it reads the race as it stands, drives the race's next laps, checks the API, then the open page.
  - Read the starting state from the app rather than assuming the fixture's, so a re-run against the same data (UI mode) still holds.

A suite that starts with a person clicking and later waits on a push is still User Workflow: the type describes what triggers the suite.

### Test Depth

- **Smoke** (`TAGS.Smoke`) is the quick look a developer takes after a change: the page loads, the controls are there, the data shows. A smoke step **changes no data**. Where an action would write, it stubs that request (`page.route`) and checks the page's response to the stub. Smoke suites are fast enough to run after every deploy.
- **Comprehensive** (`TAGS.Comprehensive`) acts like the real user or automation and lets the change reach the server, then verifies it. It runs to completion and is what proves a feature works after a deploy.

A comprehensive suite (or step) owns its data:

- **Clean up**: delete what it created and revert what it changed, pass or fail (`afterAll`/`afterEach`). Leave the environment as you found it.
- **Same data every run**: records come from `Fixtures/`, so a run is repeatable.
- **Realistic data**: fixtures look like production records (a real track, plausible stint lengths), not `test1`/`foo`.

### Test Tags

As a rule of thumb, every test MUST have at least one tag. Tags let us organize the tests and control _where_ they run and what level of detail they go into. When all tests in a test suite use a tag it should go on the Suite, otherwise we should put tags as close to the test as possible.

- Every suite carries exactly one **type** tag (User Workflow or Functional) and, usually, one **depth** tag (Smoke or Comprehensive).
- Import `TAGS` from `Utilities/tags.ts`, not from the package: it adds this project's tags to the package's.
- Only suite tags select what runs. The runner puts them in the test's title, which `--grep` matches. A step's tag is recorded in the report but cannot select or skip that step. A Smoke suite with one step that writes tags that step `TAGS.Comprehensive`, so the report shows which step changes data.

Additionally there are a few tags which contradict each other and should not be used together:

- **Smoke vs Comprehensive** - These identify the level of granularity the test goes into (see Test Depth): a step either leaves the data alone or changes it.
- **User Workflow vs Functional** - These describe _what_ is being tested and allow us to organize our tests along that boundary (see Test Types): a suite has one trigger.

Two tags stand apart:

- **`TAGS.Accessability`** (the package's spelling): the suite or step checks an accessibility choice (theme, reduced motion, colour-blind palettes, touch sizes).
- **`TAGS.screenshots`**: the suite produces screenshots for docs and PRs and verifies nothing. It lives in `Screenshots/` and is left out of CI validation runs.

### Selectors and waits

- **Semantic selectors**: `getByRole` with the accessible name, then `getByLabel`, then `getByText`. They find what the user finds, and a failing one points at a real accessibility gap. A CSS class or an element path breaks with any restyle.
- **Web-first waits**: wait on a condition the user would see, with `await expect(locator).toBeVisible()` / `toHaveText()`, or `page.waitForResponse` for a request. The assertion retries until it holds, so a failure is fast and names what never appeared. A fixed timeout (`waitForTimeout`) is slow when the app is fast and flaky when it is slow.
- Give an `expect` a message when the locator alone does not say what is wrong (`expect(slot, 'Slot 4 should show the new driver')`).

### Avoid anonymous functions

It is an anti-pattern to write

### Utilities over one-off functions

It can be tempting to use functions outside of the suite (like handlers) to actually write the tests, especially as tests get more complex:

```ts
export const FileUploadSuite: TestSuite = {
  // ...
  steps: [
    {
      action: 'Go to the upload page',
      expectedOutcome: 'The page loads and the upload form is visible',
      test: viewUploadPage,
    },
  ],
};

async function viewUploadPage({ page }: { page: Page }) {
  await page.goto('/upload');

  await expect(page.getByRole('form'), 'The upload form should be visible').toBeVisible();
}
```

This is an Anti-Pattern **because** it makes the file more difficult to read. I have often seen this when the agents are working on these tests. Especially when the same functionality is used over and over again.

The actual tests SHOULD STAY INSIDE THE SUITE, so the suite reads top to bottom as the test plan it is:

```ts
export const FileUploadSuite: TestSuite = {
  // ...
  steps: [
    {
      action: 'Go to the upload page',
      expectedOutcome: 'The page loads and the upload form is visible',
      test: async ({ page }) => {
        await page.goto('/upload');

        await expect(page.getByRole('form'), 'The upload form should be visible').toBeVisible();
      },
    },
  ],
};
```

Any helpers should go into the `e2e/Utilities/*` folder in a file named after what it is covering. A helper does a piece of setup or plumbing several suites share (signing in, creating a schedule through the API, cleaning one up). The step's own action and its assertions stay in the step.

## Fixtures

`Fixtures/` holds the records the suites create and check: one file per kind of record, exported as plain objects. Suites import them rather than writing records inline, so every run uses the same data and a change to a record's shape is a one-file edit.

`Fixtures/database.sql` is the data every run starts from; its header lists what it seeds. In short: the test account and seven teammates; a draft, three signup-open (one owned by a teammate, and two half signed up for the Planner screenshots: a team of four and a team of eight), a final and two Live schedules; and the Live races' sessions, stints, laps and stops: Sebring 12 Hours with two repairs after incidents, which put it off plan, and Bathurst 12 Hour with routine stops, on plan. Their laps give each driver a pace and fuel a lap, and mark out laps, in laps and Sebring's two contact laps as not counted (the lap history, suite 008); the paces cancel out, so the forecast's working lap time barely moves.

- Write rows as the app writes them, change history included, so history, Undo and Restore read true. Its `pg_temp` helpers (`add_member`, `set_position`, `fill_even`, `set_status`) do that.
- Times are relative to `now()`, so Sebring is always 3 h 27 m in and Bathurst 4 h 15 m in.
- A suite that needs other data adds it here, in the same change as the suite, and to the matching `Fixtures/<record>.ts` (`schedules.ts` names the seeded schedules).
- A Live race needs more than rows: the server lists it only while it holds the session in memory, which it restores at start from the Redis checkpoint `scripts/e2e-prepare.mjs` writes from the open stint. A second Live race needs only its rows (`e2e_race` takes one per race): the script checkpoints every open stint.
- With two Live races, Race Control shows neither until one is picked (`Docs/Specs/schedule-session-link.md` §3). A suite that opens Race Control picks its race first: `chooseLiveSchedule` (`Utilities/race-control.ts`).
- A suite that drives a race with the simulator while another suite drives the other gives its drive its own `clientId`: one client id in two sessions confuses the server.

## CI

The `e2e` job in `.github/workflows/ci.yml` runs every suite on pushes and same-repo pull requests, against fresh Redis and PostgreSQL containers (`infra/docker-compose.yml`). Pull requests from forks get no secrets and skip it. It signs in to the real Authentik, so the repo needs:

| Name                                           | Kind     | What                                                                                                 |
| ---------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `E2E_USERNAME`, `E2E_PASSWORD`                 | secret   | The test account                                                                                     |
| `E2E_USER_SUB`                                 | secret   | The test account's OIDC subject                                                                      |
| `E2E_OIDC_CLIENT_ID`, `E2E_OIDC_CLIENT_SECRET` | secret   | The provider the e2e server uses; its redirect URIs include `http://localhost:3100/api/v1/auth/code` |
| `E2E_OIDC_DISCOVERY_URL`                       | variable | The provider's `.well-known/openid-configuration` URL                                                |
| `NPM_TOKEN`                                    | secret   | The private registry, as the other jobs use                                                          |

A failed run uploads `playwright-report/` for 7 days. The repo is public: nothing the sign-in steps do is recorded, and the teardown has revoked the sessions by then.
