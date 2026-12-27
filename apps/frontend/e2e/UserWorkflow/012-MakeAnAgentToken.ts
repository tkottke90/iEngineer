import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { TAGS } from '../Utilities/tags';

// Both viewport projects run this against one database, so each run names its own token.
const NAME = `e2e agent ${Date.now()}-${process.pid}`;

export const MakeAnAgentTokenSuite: TestSuite = {
  id: 12,
  name: 'Make An Agent Token',
  purpose:
    'Verify that a signed-in user can make a token for their AI agent, see its value once and revoke it',
  tag: [TAGS.UserWorkflow],
  steps: [
    {
      action: 'Open the Agents preferences and make a token',
      expectedOutcome: 'Its value is shown and the token is listed',
      test: async ({ page }) => {
        await page.goto('/preferences/agents');
        await page.getByRole('textbox', { name: 'Token name' }).fill(NAME);
        await page.getByRole('button', { name: 'Make token' }).click();

        await expect(page.getByRole('status')).toContainText('ie_mcp_');
        await expect(page.getByRole('list', { name: 'Tokens' })).toContainText(NAME);
      },
    },
    {
      action: 'Reload the page',
      expectedOutcome: 'The token is still listed and its value is gone',
      test: async ({ page }) => {
        await page.reload();

        await expect(page.getByRole('list', { name: 'Tokens' })).toContainText(NAME);
        await expect(page.getByText(/ie_mcp_/)).toHaveCount(0);
      },
    },
    {
      action: 'Revoke the token and confirm',
      expectedOutcome: 'The token leaves the list',
      test: async ({ page }) => {
        await page.getByRole('button', { name: `Revoke ${NAME}` }).click();
        await page.getByRole('button', { name: 'Revoke', exact: true }).click();

        await expect(page.getByRole('button', { name: `Revoke ${NAME}` })).toHaveCount(0);
      },
    },
  ],
};

suiteRunner(MakeAnAgentTokenSuite);
