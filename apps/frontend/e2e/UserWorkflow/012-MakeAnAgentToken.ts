import { expect } from '@playwright/test';
import { suiteRunner, type TestSuite } from '@tkottke90/playwrite-test-runner';
import { TAGS } from '../Utilities/tags';

// Both viewport projects run this against one database, so each run names its own token.
const NAME = `e2e agent ${Date.now()}-${process.pid}`;

export const MakeAnAgentTokenSuite: TestSuite = {
  id: 12,
  name: 'Make An Agent Token',
  purpose:
    'Verify that a signed-in user can make a token for their AI agent, use it, see its value only once and revoke it',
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
      action: 'Have an agent ask for the overlays with the token',
      expectedOutcome: 'The server answers with the lists the user can see',
      test: async ({ page }) => {
        const value = /ie_mcp_[\w-]{43}/.exec(await page.getByRole('status').innerText())![0];
        const response = await page.request.post('/mcp', {
          headers: {
            Authorization: `Bearer ${value}`,
            Accept: 'application/json, text/event-stream',
          },
          data: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'list_items', arguments: {} },
          },
        });

        expect(response.status()).toBe(200);
        const { result } = await response.json();
        expect(result.isError).toBeFalsy();
        expect(JSON.parse(result.content[0].text)).toHaveProperty('overlays');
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
