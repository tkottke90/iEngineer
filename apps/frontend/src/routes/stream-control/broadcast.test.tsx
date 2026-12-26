import type { TriggersView } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TriggersButton, TriggersDrawer } from '@/components/triggers/triggers-drawer';
import { createShotsModel } from '@/models/shots.model';
import { createTriggersModel } from '@/models/triggers.model';
import { StreamBroadcast } from './broadcast';

const server = vi.hoisted(() => ({
  triggers: null as unknown,
  shots: null as unknown,
  request: vi.fn(),
}));
vi.mock('@/services/socket', async (actual) => ({
  ...(await actual<typeof import('@/services/socket')>()),
  socket: {
    subscribe: (channel: string, listener: (details: unknown) => void) => {
      listener(channel === 'shots' ? server.shots : server.triggers);
      return () => {};
    },
    request: server.request,
  },
}));
vi.mock('@/components/layout/app-layout', () => ({
  AppLayout: ({ children }: { children?: ComponentChildren }) => <main>{children}</main>,
}));

const TRIGGERS: TriggersView = {
  armed: false,
  sceneDelayMs: 0,
  error: null,
  last: {
    ruleName: 'Pit entry',
    shotName: 'Pit stop',
    at: Date.now() - 42_000,
    outcome: 'lined_up',
    detail: null,
  },
  rules: [
    {
      id: 1,
      name: 'Pit entry',
      condition: { type: 'pit_enter' },
      shotId: 5,
      mode: 'switch',
      enabled: true,
      problem: null,
    },
    {
      id: 2,
      name: 'Rain',
      condition: { type: 'rain_start' },
      shotId: 9,
      mode: 'line_up',
      enabled: false,
      problem: 'shot_deleted',
    },
  ],
};
const SAVED = [{ id: 5, name: 'Pit stop', content: { obs: { scene: 'Pit' }, camera: null } }];

describe('broadcast triggers', () => {
  let root: HTMLElement;

  beforeEach(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    server.triggers = TRIGGERS;
    server.shots = { saved: SAVED, computers: { obs: null, camera: null } };
    server.request.mockReset().mockResolvedValue({ ok: true, reason: null });
    root = document.body.appendChild(document.createElement('div'));
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    localStorage.clear();
  });

  const show = (node: preact.VNode) => act(() => render(node, root));
  const press = (label: string) =>
    act(async () => {
      const button = [...root.querySelectorAll('button')].find(
        (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label,
      );
      button!.click();
    });

  it('lists the rules with what they do, and switches them', async () => {
    show(<StreamBroadcast />);

    expect(root.textContent).toContain('Pit road: enters → Pit stop · Switch');
    expect(root.textContent).toContain('Its shot was deleted');
    await press('Triggers');
    expect(server.request).toHaveBeenLastCalledWith('triggers:arm', { armed: true });
    await press('Rain enabled');
    expect(server.request).toHaveBeenLastCalledWith('triggers:enable', { id: 2, enabled: true });
    await press('Move Rain up');
    expect(server.request).toHaveBeenLastCalledWith('triggers:move', { id: 2, up: true });
  });

  it('saves an edited rule', async () => {
    show(<StreamBroadcast />);
    await press('Edit Pit entry');
    await act(async () => {
      root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    });

    expect(server.request).toHaveBeenLastCalledWith('triggers:save', {
      id: 1,
      rule: {
        name: 'Pit entry',
        condition: { type: 'pit_enter' },
        shotId: 5,
        mode: 'switch',
        enabled: true,
      },
    });
  });

  it('says on its button whether triggers are on, and shows the rules in the drawer', async () => {
    const model = createTriggersModel();
    model.subscribe();
    const open = signal(false);
    const onClose = vi.fn();
    show(
      <>
        <TriggersButton model={model} open={open} />
        <TriggersDrawer model={model} onClose={onClose} />
      </>,
    );

    expect(root.textContent).toContain('Triggers · Off');
    const drawer = root.querySelector('dialog')!.textContent;
    expect(drawer).toContain('Last: Pit entry → Pit stop (lined up), 0:42 ago');
    expect(drawer).toContain('Edit rules in Broadcast');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('fills Next with a lined-up shot once, keeping later edits', () => {
    server.shots = {
      saved: SAVED,
      linedUp: { ruleName: 'Pit entry', content: SAVED[0]!.content, at: 10 },
    };
    const first = createShotsModel();
    first.subscribe();
    expect(first.next.value.scene).toBe('Pit');

    first.edit({ scene: 'Racing' });
    const reopened = createShotsModel();
    reopened.subscribe();
    expect(reopened.next.value.scene).toBe('Racing');
  });
});
