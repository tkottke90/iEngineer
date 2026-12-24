import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/services/api';
import type { UserClient } from '@/services/user-clients.service';
import { ClientsList, registeredText, shortId, statusText, versionText } from './clients-list';

const RIG = '6f1c2d4e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
const OLD = '7a2d3e5f-9b8c-4d4e-8f3a-2b3c4d5e6f70';
const CLIENTS: UserClient[] = [
  {
    clientId: RIG,
    registeredAt: new Date('2026-12-12T10:00:00Z'),
    lastSeenAt: new Date('2026-12-18T21:40:00Z'),
    connected: true,
    clientVersion: '1.3.0',
  },
  {
    clientId: OLD,
    registeredAt: new Date('2026-11-03T10:00:00Z'),
    lastSeenAt: new Date('2026-12-09T21:40:00Z'),
    connected: false,
    clientVersion: null,
  },
];

describe('clients-list text', () => {
  it('shortens an id to its first 8 characters', () => {
    expect(shortId(RIG)).toBe('6f1c2d4e');
  });

  it('gives the registration date', () => {
    expect(registeredText(new Date('2026-12-12T10:00:00Z'), 'UTC')).toBe('12 Dec 2026');
  });

  it('gives a known version with a v', () => {
    expect(versionText('1.3.0')).toBe('v1.3.0');
  });

  it('gives a dash for an unknown version', () => {
    expect(versionText(null)).toBe('—');
  });

  it('says a connected client is connected', () => {
    expect(statusText({ connected: true, lastSeenAt: null }, 'UTC')).toBe('● Connected');
  });

  it('gives when a disconnected client was last seen', () => {
    expect(
      statusText({ connected: false, lastSeenAt: new Date('2026-12-09T21:40:00Z') }, 'UTC'),
    ).toBe('Last seen 9 Dec, 21:40');
  });

  it('says a client never seen was never seen', () => {
    expect(statusText({ connected: false, lastSeenAt: null }, 'UTC')).toBe('Never seen');
  });
});

describe('ClientsList', () => {
  const host = document.createElement('div');
  let api: { list: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
  let visibility: DocumentVisibilityState;
  let doc: Document;

  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
  const mount = async () => {
    act(() => render(<ClientsList api={api as never} doc={doc} timeZone="UTC" />, host));
    await settle();
  };
  const rows = () =>
    [...host.querySelectorAll('table[aria-label="Desktop clients"] tbody tr')].map(
      (r) => r.textContent,
    );

  beforeEach(() => {
    document.body.appendChild(host);
    api = {
      list: vi.fn().mockResolvedValue(CLIENTS),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    visibility = 'visible';
    const target = new EventTarget();
    Object.defineProperty(target, 'visibilityState', { get: () => visibility });
    doc = target as unknown as Document;
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => render(null, host));
    host.remove();
  });

  it('lists each client with its registration and status', async () => {
    await mount();

    expect(rows()).toEqual([
      '6f1c2d4e12 Dec 2026v1.3.0● ConnectedRemove',
      '7a2d3e5f3 Nov 2026—Last seen 9 Dec, 21:40Remove',
    ]);
    expect(host.querySelector('code')?.getAttribute('title')).toBe(RIG);
  });

  it('gives each client a card for phone widths', async () => {
    await mount();
    const cards = host.querySelector('ul[aria-label="Desktop clients"]')!;

    expect(cards.className).toContain('md:hidden');
    expect(cards.querySelectorAll('li')).toHaveLength(2);
    expect(cards.textContent).toContain('Registered 12 Dec 2026 · v1.3.0');
    expect(cards.textContent).toContain('Registered 3 Nov 2026 · —');
  });

  it('heads the table with the version and explains a missing one', async () => {
    await mount();
    const heads = [...host.querySelectorAll('table th')].map((h) => h.textContent);
    const unknown = host.querySelectorAll('table tbody tr')[1]!.children[2]!;

    expect(heads).toContain('Version');
    expect(unknown.getAttribute('title')).toBe('Not known until the app next signs in');
  });

  it('says how to add a client when there is none', async () => {
    api.list.mockResolvedValue([]);
    await mount();

    expect(host.textContent).toContain('Sign in from the iEngineer desktop app to add one.');
  });

  it("says when the list can't be read", async () => {
    api.list.mockRejectedValue(new ApiError(500, 'boom'));
    await mount();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't reach the server");
  });

  it('reads the list again every 10 s while visible', async () => {
    vi.useFakeTimers();
    act(() => render(<ClientsList api={api as never} doc={doc} timeZone="UTC" />, host));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('stops reading while hidden and reads once when shown again', async () => {
    vi.useFakeTimers();
    act(() => render(<ClientsList api={api as never} doc={doc} timeZone="UTC" />, host));
    visibility = 'hidden';
    act(() => void doc.dispatchEvent(new Event('visibilitychange')));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(api.list).toHaveBeenCalledTimes(1);

    visibility = 'visible';
    act(() => void doc.dispatchEvent(new Event('visibilitychange')));
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('asks before removing a client, then removes it', async () => {
    await mount();
    const remove = [...host.querySelectorAll('table button')].find(
      (b) => b.textContent === 'Remove',
    ) as HTMLButtonElement;
    act(() => remove.click());
    const dialog = host.querySelector('dialog[open]')!;

    expect(dialog.getAttribute('aria-label')).toBe('Remove client 6f1c2d4e?');
    expect(dialog.textContent).toContain(
      'The app on that PC loses its connection and must sign in again to reconnect.',
    );
    expect(api.remove).not.toHaveBeenCalled();

    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Remove')!;
    await act(async () => {
      confirm.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(api.remove).toHaveBeenCalledWith(RIG);
    expect(rows()).toEqual(['7a2d3e5f3 Nov 2026—Last seen 9 Dec, 21:40Remove']);
    expect(host.querySelector('dialog[open]')).toBeNull();
  });
});
