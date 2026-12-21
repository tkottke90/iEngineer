import { existsSync, rmSync } from 'node:fs';
import { expect, request, test as teardown } from '@playwright/test';
import { TEST_USERS } from './users';

// Not a TestSuite: runs after every suite (the setup project's teardown). Signing out ends the session at the server,
// which revokes the refresh token at the provider, so the saved cookies, and any trace or report that caught them, are
// dead once the run is over.

for (const user of TEST_USERS) {
  teardown(`sign out ${user.name}`, async ({ baseURL }) => {
    if (!existsSync(user.storageState)) return;

    const api = await request.newContext({ baseURL, storageState: user.storageState });
    // The server answers with a redirect to the provider's logout page; the revocation has happened by then.
    const response = await api.get('/api/v1/auth/logout', { maxRedirects: 0 });
    await api.dispose();
    rmSync(user.storageState);

    expect(response.status(), `${user.name} should be signed out`).toBe(302);
  });
}
