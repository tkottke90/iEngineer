import type { AgentToken, AgentTokenRequest } from '@iracing-engineer/types';
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentsPage } from './agents-page';

vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ children }: { children?: ComponentChildren }) => <div>{children}</div>,
}));
vi.mock('@/services/app.service', () => ({ usePublicUrl: () => ({ value: null }) }));

const token = (patch: Partial<AgentToken> = {}): AgentToken => ({
  id: 1,
  name: 'Desktop',
  scopes: ['overlays:read'],
  createdAt: '2026-12-01T00:00:00.000Z',
  expiresAt: '2099-01-01T00:00:00.000Z',
  lastUsedAt: null,
  webhook: null,
  ...patch,
});

function fakeApi(held: AgentToken[]) {
  return {
    list: vi.fn(async () => ({ tokens: [...held] })),
    create: vi.fn(async (body: AgentTokenRequest) => {
      const made = token({ id: 2, name: body.name, scopes: body.scopes });
      held.push(made);
      return { token: made, value: 'ie_mcp_secret' };
    }),
    revoke: vi.fn(async (id: number) => {
      held.splice(
        held.findIndex((t) => t.id === id),
        1,
      );
    }),
    removeWebhook: vi.fn(async (id: number) => {
      held.find((t) => t.id === id)!.webhook = null;
    }),
  };
}

describe('Preferences Agents page', () => {
  const host = document.createElement('div');
  const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
  const mount = async (held: AgentToken[] = []) => {
    const api = fakeApi(held);
    act(() => render(<AgentsPage api={api} />, host));
    await settle();
    return api;
  };
  const text = () => host.textContent ?? '';
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find(
      (b) => b.textContent === name || b.getAttribute('aria-label') === name,
    )!;
  const tick = (label: string) =>
    act(() => {
      [...host.querySelectorAll('label')]
        .find((l) => l.textContent?.startsWith(label))!
        .querySelector('input')!
        .click();
    });

  beforeEach(() => {
    document.body.appendChild(host);
  });

  afterEach(() => {
    act(() => render(null, host));
    host.remove();
  });

  it("shows where a token's events are sent and removes it", async () => {
    const api = await mount([
      token({
        webhook: {
          url: 'https://agent.example/hook',
          types: [],
          lastDeliveryAt: null,
          lastStatus: null,
        },
      }),
    ]);
    expect(text()).toContain('https://agent.example/hook');

    await act(async () => button('Remove the webhook of Desktop').click());
    await settle();

    expect(api.removeWebhook).toHaveBeenCalledWith(1);
    expect(text()).not.toContain('agent.example');
  });

  it('makes a read-only, 90 day token by default and shows its value once', async () => {
    const api = await mount();
    expect(text()).toContain('No tokens yet.');
    const input = host.querySelector<HTMLInputElement>('input[name="token-name"]')!;

    act(() => {
      input.value = ' Laptop ';
      input.dispatchEvent(new Event('input'));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    });
    await settle();

    expect(api.create).toHaveBeenCalledWith({
      name: 'Laptop',
      scopes: ['overlays:read'],
      days: 90,
    });
    expect(text()).toContain('ie_mcp_secret');
    expect(button('Revoke Laptop')).toBeTruthy();
  });

  it('warns when one token would have both live data and writing', async () => {
    await mount();
    expect(host.querySelector('[role="note"]')).toBeNull();

    tick('Change your overlays');
    tick('Read your live session');

    expect(host.querySelector('[role="note"]')?.textContent).toMatch(/strangers/);
  });

  it('revokes a token only after confirming', async () => {
    const api = await mount([token()]);
    act(() => button('Revoke Desktop').click());
    expect(api.revoke).not.toHaveBeenCalled();

    const confirm = [...host.querySelectorAll('button')]
      .filter((b) => b.textContent === 'Revoke')
      .at(-1)!;
    await act(async () => confirm.click());
    await settle();

    expect(api.revoke).toHaveBeenCalledWith(1);
    expect(text()).toContain('No tokens yet.');
  });
});
