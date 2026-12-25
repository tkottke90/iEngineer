import type {
  SavedShot,
  ShotCar,
  ShotContent,
  ShotReply,
  ShotRole,
  ShotsView,
  TakeResult,
} from '@iracing-engineer/types';
import { batch, signal } from '@preact/signals';
import { socket as defaultSocket, type SocketClient } from '@/services/socket';

const NEXT_KEY = 'iengineer.shots.next';
/** When the last lined-up shot that filled the box was lined up, so reopening does not overwrite later edits. */
const LINED_KEY = 'iengineer.shots.lined-up-at';
/** The server waits 5 s for OBS's ack. */
const REPLY_TIMEOUT_MS = 8_000;

type Socket = Pick<SocketClient, 'subscribe' | 'request'>;

/** The Next box as typed. An empty scene or camera group means "don't change". */
export interface Draft {
  /** The saved shot it was filled from, which Save replaces. */
  id: number | null;
  name: string;
  scene: string;
  transition: string;
  duration: string;
  group: string;
  /** A role, or `#` and a car number. */
  car: ShotRole | `#${string}`;
}

export const EMPTY_DRAFT: Draft = {
  id: null,
  name: '',
  scene: '',
  transition: '',
  duration: '',
  group: '',
  car: 'us',
};

const carOf = (car: Draft['car']): ShotCar =>
  car.startsWith('#') ? { number: car.slice(1) } : { role: car as ShotRole };

/** The shot the box describes; null while neither side is set. */
export function contentOf(draft: Draft): ShotContent | null {
  const millis = draft.duration.trim();
  const obs = draft.scene
    ? {
        scene: draft.scene,
        ...(draft.transition ? { transition: draft.transition } : {}),
        ...(millis ? { durationMs: Number(millis) } : {}),
      }
    : null;
  const camera = draft.group ? { groupName: draft.group, car: carOf(draft.car) } : null;
  return obs || camera ? { obs, camera } : null;
}

export function draftOf({
  id,
  name,
  content,
}: Omit<SavedShot, 'id'> & { id: number | null }): Draft {
  const car = content.camera?.car;
  return {
    id,
    name,
    scene: content.obs?.scene ?? '',
    transition: content.obs?.transition ?? '',
    duration: content.obs?.durationMs?.toString() ?? '',
    group: content.camera?.groupName ?? '',
    car: !car ? 'us' : 'role' in car ? car.role : `#${car.number}`,
  };
}

/** What a shot names that does not exist now. An empty list is one not known yet, so it marks nothing. */
export function missingFrom(
  content: ShotContent,
  scenes: string[],
  groups: string[],
): string | null {
  const scene = content.obs?.scene;
  if (scene && scenes.length && !scenes.includes(scene)) return `No scene ${scene} in OBS`;
  const group = content.camera?.groupName;
  if (group && groups.length && !groups.includes(group))
    return `No ${group} camera in this session`;
  return null;
}

/** A line per side that failed. */
export function takeFailures(result: TakeResult): string[] {
  return [
    ...(result.obs && !result.obs.ok ? [`Scene: ${result.obs.reason}`] : []),
    ...(result.camera && !result.camera.ok ? [`Camera: ${result.camera.reason}`] : []),
  ];
}

function readDraft(storage: Storage): Draft {
  try {
    const stored = JSON.parse(storage.getItem(NEXT_KEY) ?? 'null') as Partial<Draft> | null;
    return { ...EMPTY_DRAFT, ...stored };
  } catch {
    return EMPTY_DRAFT;
  }
}

/** The shots panel's state (Docs/Specs/obs-shots.md). Editing the Next box sends nothing; it is kept per device. */
export function createShotsModel(socket: Socket = defaultSocket, storage: Storage = localStorage) {
  const view = signal<ShotsView | null>(null);
  const next = signal<Draft>(readDraft(storage));
  const busy = signal(false);
  const failures = signal<string[]>([]);

  const setNext = (draft: Draft) => {
    next.value = draft;
    storage.setItem(NEXT_KEY, JSON.stringify(draft));
  };

  /** One request at a time; `lines` turns its reply into what to show. */
  async function send<T>(type: string, details: object, lines: (reply: T) => string[]) {
    if (busy.peek()) return false;
    batch(() => {
      busy.value = true;
      failures.value = [];
    });
    let problems: string[];
    try {
      problems = lines(await socket.request<T>(type, details, REPLY_TIMEOUT_MS));
    } catch {
      problems = ['The server did not answer. Check what is on air.'];
    }
    batch(() => {
      busy.value = false;
      failures.value = problems;
    });
    return problems.length === 0;
  }

  const refusal = (reply: ShotReply) => (reply.ok ? [] : [reply.reason ?? 'That did not work']);

  return {
    view,
    next,
    busy,
    failures,

    subscribe(): () => void {
      return socket.subscribe('shots', (details) => {
        const pushed = details as ShotsView;
        if (!Array.isArray(pushed?.saved)) return;
        view.value = pushed;
        const lined = pushed.linedUp;
        if (lined && storage.getItem(LINED_KEY) !== String(lined.at)) {
          storage.setItem(LINED_KEY, String(lined.at));
          failures.value = [];
          setNext(draftOf({ id: null, name: '', content: lined.content }));
        }
        const draft = next.peek();
        const match = pushed.saved.find((shot) => shot.name === draft.name);
        if (draft.id === null && draft.name && match) setNext({ ...draft, id: match.id });
      });
    },

    edit(change: Partial<Draft>): void {
      setNext({ ...next.peek(), ...change });
    },

    /** Fills the box; nothing changes on air. */
    fill(shot: SavedShot): void {
      failures.value = [];
      setNext(draftOf(shot));
    },

    clear(): void {
      failures.value = [];
      setNext(EMPTY_DRAFT);
    },

    async take(): Promise<void> {
      const content = contentOf(next.peek());
      if (content) await send<TakeResult>('shots:take', { content }, takeFailures);
    },

    async back(): Promise<void> {
      await send<TakeResult>('shots:back', {}, (result) =>
        result.obs || result.camera
          ? takeFailures(result)
          : ['Nothing to go back to: no camera had been chosen before.'],
      );
    },

    /** Saves the box, over the shot it came from unless `name` makes a new one. */
    async save(name?: string): Promise<boolean> {
      const draft = next.peek();
      const content = contentOf(draft);
      if (!content) return false;
      const saved = await send<ShotReply>(
        'shots:save',
        { id: name === undefined ? draft.id : null, name: name ?? draft.name, content },
        refusal,
      );
      // The new shot's id comes with the next view.
      if (saved && name !== undefined) setNext({ ...next.peek(), id: null, name: name.trim() });
      return saved;
    },

    async remove(): Promise<void> {
      const { id } = next.peek();
      if (id === null) return;
      if (await send<ShotReply>('shots:delete', { id }, refusal)) setNext(EMPTY_DRAFT);
    },

    async setComputers(obs: string | null, camera: string | null): Promise<void> {
      await send<ShotReply>('shots:computers', { obs, camera }, refusal);
    },
  };
}

export type ShotsModel = ReturnType<typeof createShotsModel>;
