import type { Access, OverlayListItem, OverlayMeta } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import { ApiError } from '@/services/api';
import {
  createOverlay,
  deleteOverlay,
  duplicateOverlay,
  listOverlays,
  setOverlayLive,
  type NewOverlay,
} from '@/services/overlays.service';

export type OverlayListStatus = 'loading' | 'ready' | 'error';

/** An action's outcome: the value, or what to tell the user. Actions never throw. */
export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string };

export interface OverlayApi {
  listOverlays: typeof listOverlays;
  createOverlay: typeof createOverlay;
  duplicateOverlay: typeof duplicateOverlay;
  deleteOverlay: typeof deleteOverlay;
  setOverlayLive: typeof setOverlayLive;
}

const SERVICE: OverlayApi = {
  listOverlays,
  createOverlay,
  duplicateOverlay,
  deleteOverlay,
  setOverlayLive,
};

/** Which items a list shows (Docs/Specs/overlay-ownership.md §3): kept in the URL as `?show=`. */
export type Show = 'all' | 'mine' | 'shared';

/** `?show=` as a Show; anything else is all. */
export function parseShow(value: unknown): Show {
  return value === 'mine' || value === 'shared' ? value : 'all';
}

/** The items a Show keeps: the caller's own (`mine`), those shared with them (`shared`), or every one. */
export function shown<T extends { access: Access }>(items: readonly T[], show: Show): T[] {
  if (show === 'all') return [...items];
  return items.filter((item) => item.access === (show === 'mine' ? 'owner' : 'viewer'));
}

/** What a failed request means to the user: the server's own words when it gave some. */
export function overlayError(error: unknown, noun = 'overlay'): string {
  if (error instanceof ApiError) {
    if (error.code === 'exists') return 'That slug is already used';
    if (error.serverMessage) return error.serverMessage;
    if (error.status === 404) return `That ${noun} no longer exists`;
  }
  return "Couldn't reach the server";
}

/** A request as an outcome: its answer, or what went wrong in the user's words. */
export async function attempt<T>(run: () => Promise<T>, noun = 'overlay'): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, message: overlayError(error, noun) };
  }
}

/** The overlay list and its actions (Docs/Specs/stream-control-overlay-list.md). */
export class OverlayList {
  readonly #items = signal<OverlayListItem[]>([]);
  readonly #status = signal<OverlayListStatus>('loading');
  readonly #error = signal<string | null>(null);

  constructor(private readonly api: OverlayApi = SERVICE) {}

  get items(): ReadonlySignal<OverlayListItem[]> {
    return this.#items;
  }

  get status(): ReadonlySignal<OverlayListStatus> {
    return this.#status;
  }

  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }

  /** Reads the list; a failure keeps the overlays already shown and says why. */
  async load(): Promise<void> {
    if (this.#status.peek() === 'error') this.#status.value = 'loading';
    const outcome = await attempt(() => this.api.listOverlays());
    batch(() => {
      if (outcome.ok) {
        this.#items.value = outcome.value;
        this.#status.value = 'ready';
        this.#error.value = null;
      } else {
        this.#status.value = 'error';
        this.#error.value = outcome.message;
      }
    });
  }

  create(input: NewOverlay): Promise<Outcome<OverlayMeta>> {
    return attempt(() => this.api.createOverlay(input));
  }

  /** Copies an overlay, then reloads: the server answers with the copy, not its list entry. */
  async duplicate(
    path: string,
    copy: { newSlug: string; newName: string },
  ): Promise<Outcome<OverlayMeta>> {
    const outcome = await attempt(() => this.api.duplicateOverlay(path, copy));
    if (outcome.ok) await this.load();
    return outcome;
  }

  async remove(path: string): Promise<Outcome<void>> {
    const outcome = await attempt(() => this.api.deleteOverlay(path));
    if (outcome.ok) await this.load();
    return outcome;
  }

  /** Turns live data on or off; the entry takes the server's answer. */
  async setLive(path: string, live: boolean): Promise<Outcome<OverlayMeta>> {
    const outcome = await attempt(() => this.api.setOverlayLive(path, live));
    if (outcome.ok) {
      const { live: saved, updatedAt } = outcome.value;
      this.#items.value = this.#items
        .peek()
        .map((o) => (o.path === path ? { ...o, live: saved, updatedAt } : o));
    }
    return outcome;
  }
}
