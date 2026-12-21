import { expect, test as setup, type Page } from '@playwright/test';
import { credentialsOf, TEST_USERS, type TestUser } from './users';

// Not a TestSuite: the setup project runs this before any suite, signing each test user in and saving its cookies
// (e2e/AGENTS.md, Signing in). The session is the provider's own tokens, which the server checks against the provider
// on every request, so it cannot be made up; it has to come from a real sign-in. auth.teardown.ts ends it after the run.

// Under the test's own timeout, so a stuck sign-in fails here, with the browser closed, rather than at the timeout.
const SIGN_IN_TIMEOUT_MS = 20_000;

for (const user of TEST_USERS) {
  setup(`sign in ${user.name}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    try {
      const page = await context.newPage();
      await signIn(page, user);
      expect(await isSignedIn(page), `${user.name} should be signed in`).toBe(true);
      await context.storageState({ path: user.storageState });
    } finally {
      // A failure's report snapshots every open page, and a refused password is still in its field: no page is left
      // open to be snapshotted.
      await context.close();
    }
  });
}

async function isSignedIn(page: Page): Promise<boolean> {
  return (await page.request.get('/api/v1/auth/me')).ok();
}

async function signIn(page: Page, user: TestUser) {
  const { username, password } = credentialsOf(user);

  await page.goto('/api/v1/auth/login');
  const provider = new URL(page.url()).origin;

  // Authentik's two-step flow (default-authentication-flow), not our page: the identification stage, then the password
  // stage. The names are the flow's own, as recorded from it; a change to the flow's labels is a change here.
  await page.getByRole('textbox', { name: 'Email' }).fill(username);
  await page.getByRole('button', { name: 'Log in' }).click();
  // Waits for the password stage to replace the identification stage.
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Back to the app, or Authentik says why not ("Invalid password") and stays on its page.
  const left = page
    .waitForURL((url) => url.origin !== provider, { timeout: SIGN_IN_TIMEOUT_MS })
    .then(() => null);
  const refused = page
    .getByRole('alert')
    .first()
    .textContent({ timeout: SIGN_IN_TIMEOUT_MS })
    .then((text) => text?.trim() || 'the sign-in was refused');
  // The race's loser rejects once the page closes; nothing waits on it.
  left.catch(() => {});
  refused.catch(() => {});

  const refusal = await Promise.race([left, refused]);
  if (refusal) throw new Error(`Authentik refused ${user.name} (${user.usernameVar}): ${refusal}`);
  expect(page.url(), 'The server should accept the sign-in').not.toContain('login=failed');
}
