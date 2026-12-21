import path from 'node:path';

/**
 * A test account in the stack's OIDC provider (e2e/AGENTS.md, Signing in). Its credentials come from e2e/.env; the
 * app creates its own user record at the account's first sign-in.
 */
export interface TestUser {
  name: string;
  /** The saved signed-in browser state (cookies) that suites start from. */
  storageState: string;
  usernameVar: string;
  passwordVar: string;
}

const AUTH_DIR = path.join(import.meta.dirname, '..', '.auth');

function testUser(name: string, envPrefix: string): TestUser {
  return {
    name,
    storageState: path.join(AUTH_DIR, `${name}.json`),
    usernameVar: `${envPrefix}_USERNAME`,
    passwordVar: `${envPrefix}_PASSWORD`,
  };
}

/** The account every suite is signed in as unless it says otherwise. */
export const MAIN_USER = testUser('main', 'E2E');

/** Every account the setup project signs in. */
export const TEST_USERS: readonly TestUser[] = [MAIN_USER];

export function credentialsOf(user: TestUser): { username: string; password: string } {
  const username = process.env[user.usernameVar];
  const password = process.env[user.passwordVar];
  if (!username || !password) {
    throw new Error(
      `Set ${user.usernameVar} and ${user.passwordVar} for the "${user.name}" test user (apps/frontend/e2e/.env, see .env.example)`,
    );
  }
  return { username, password };
}
