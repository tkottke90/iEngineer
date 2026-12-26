import type { ShotReply, TriggerRuleInput, TriggersView } from '@iracing-engineer/types';
import { batch, signal } from '@preact/signals';
import { socket as defaultSocket, type SocketClient } from '@/services/socket';

type Socket = Pick<SocketClient, 'subscribe' | 'request'>;

/** The user's trigger rules and master switch (Docs/Specs/contracts/triggers.md). */
export function createTriggersModel(socket: Socket = defaultSocket) {
  const view = signal<TriggersView | null>(null);
  const busy = signal(false);
  const failure = signal<string | null>(null);

  /** One request at a time; answers whether it was accepted. */
  async function send(type: string, details: object): Promise<boolean> {
    if (busy.peek()) return false;
    batch(() => {
      busy.value = true;
      failure.value = null;
    });
    let problem: string | null;
    try {
      const reply = await socket.request<ShotReply>(type, details);
      problem = reply.ok ? null : (reply.reason ?? 'That did not work');
    } catch {
      problem = 'The server did not answer';
    }
    batch(() => {
      busy.value = false;
      failure.value = problem;
    });
    return problem === null;
  }

  return {
    view,
    busy,
    failure,

    subscribe(): () => void {
      return socket.subscribe('triggers', (details) => {
        const pushed = details as TriggersView;
        if (Array.isArray(pushed?.rules)) view.value = pushed;
      });
    },

    arm: (armed: boolean) => send('triggers:arm', { armed }),
    enable: (id: number, enabled: boolean) => send('triggers:enable', { id, enabled }),
    move: (id: number, up: boolean) => send('triggers:move', { id, up }),
    remove: (id: number) => send('triggers:delete', { id }),
    save: (id: number | null, rule: TriggerRuleInput) => send('triggers:save', { id, rule }),
    setDelay: (ms: number) => send('triggers:delay', { ms }),
  };
}

export type TriggersModel = ReturnType<typeof createTriggersModel>;
