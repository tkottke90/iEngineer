import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscordAccount } from './discord-account';

let container: HTMLElement;

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  render(null, container);
  container.remove();
});

const api = (status: object) => ({
  get: vi.fn().mockResolvedValue(status),
  unlink: vi.fn().mockResolvedValue(undefined),
});

async function show(fake: ReturnType<typeof api>, result: string | null = null) {
  await act(async () => {
    render(<DiscordAccount api={fake} result={result} />, container);
  });
}

describe('DiscordAccount', () => {
  it('offers to connect', async () => {
    await show(api({ available: true, account: null }));

    expect(container.querySelector('a')?.getAttribute('href')).toBe('/api/v1/discord/link/start');
  });

  it('disconnects a connected account', async () => {
    const fake = api({ available: true, account: { name: 'Sam' } });
    await show(fake);
    expect(container.textContent).toContain('Connected as Sam');

    await act(async () => container.querySelector('button')!.click());

    expect(fake.unlink).toHaveBeenCalled();
  });

  it('says when the account was already taken', async () => {
    await show(api({ available: true, account: null }), 'taken');

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Another user');
  });
});
