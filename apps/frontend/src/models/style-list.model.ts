import type { StyleListItem, StyleMeta } from '@iracing-engineer/types';
import { batch, signal, type ReadonlySignal } from '@preact/signals';
import {
  createStyle,
  deleteStyle,
  duplicateStyle,
  listStyles,
  type NewStyle,
} from '@/services/styles.service';
import { attempt, type Outcome, type OverlayListStatus } from './overlay-list.model';

export interface StyleApi {
  listStyles: typeof listStyles;
  createStyle: typeof createStyle;
  duplicateStyle: typeof duplicateStyle;
  deleteStyle: typeof deleteStyle;
}

const SERVICE: StyleApi = { listStyles, createStyle, duplicateStyle, deleteStyle };

const NOUN = 'style';

/** The style list and its actions (Docs/Specs/stream-control-styles.md §1). */
export class StyleList {
  readonly #items = signal<StyleListItem[]>([]);
  readonly #status = signal<OverlayListStatus>('loading');
  readonly #error = signal<string | null>(null);

  constructor(private readonly api: StyleApi = SERVICE) {}

  get items(): ReadonlySignal<StyleListItem[]> {
    return this.#items;
  }

  get status(): ReadonlySignal<OverlayListStatus> {
    return this.#status;
  }

  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }

  /** Reads the list; a failure keeps the styles already shown and says why. */
  async load(): Promise<void> {
    if (this.#status.peek() === 'error') this.#status.value = 'loading';
    const outcome = await attempt(() => this.api.listStyles(), NOUN);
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

  create(input: NewStyle): Promise<Outcome<StyleMeta>> {
    return attempt(() => this.api.createStyle(input), NOUN);
  }

  /** Copies a style, then reloads: the server answers with the copy, not its list entry. */
  async duplicate(
    path: string,
    copy: { newSlug: string; newName: string },
  ): Promise<Outcome<StyleMeta>> {
    const outcome = await attempt(() => this.api.duplicateStyle(path, copy), NOUN);
    if (outcome.ok) await this.load();
    return outcome;
  }

  /** Deletes a style; one an overlay uses is refused, and the server's message names the overlays. */
  async remove(path: string): Promise<Outcome<void>> {
    const outcome = await attempt(() => this.api.deleteStyle(path), NOUN);
    if (outcome.ok) await this.load();
    return outcome;
  }
}
