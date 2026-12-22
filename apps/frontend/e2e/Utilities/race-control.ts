import { expect, type Page } from '@playwright/test';

// Race Control as the suites set it up. The main user is in two Live races (Fixtures/schedules.ts: live and
// liveOnPlan), so Race Control shows neither until one is picked (Docs/Specs/schedule-session-link.md §3).

/** Picks the Live schedule in Race Control's Schedule picker and waits until the page shows it. */
export async function chooseLiveSchedule(page: Page, name: string): Promise<void> {
  const picker = page.getByRole('combobox', { name: 'Schedule' });
  await expect(picker.getByRole('option', { name }), `${name} should be offered`).toBeAttached();
  await picker.selectOption({ label: name });
  await expect(picker.locator('option:checked'), `${name} should be picked`).toHaveText(name);
}
