import type { Viewers } from '@iracing-engineer/types';

/** Someone an item can be shared with. */
export type Person = Viewers['users'][number];
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import type { ViewerSet } from '@/services/overlays.service';
import { listUsers } from '@/services/user.service';
import { attempt, type Outcome } from './overlay-list.model';

export type ShareStatus = 'loading' | 'ready' | 'error';

/** A group the dialog offers: one of the owner's, or one shared before the owner left it (only to untick). */
export interface GroupOption {
  name: string;
  mine: boolean;
}

/** The signed-in owner, as sharing needs them. */
export interface Sharer {
  id: number | null;
  groups: readonly string[];
}

/** How many matching users the search offers at once. */
export const MAX_MATCHES = 8;

/**
 * The share dialog's state (Docs/Specs/overlay-ownership.md §3): everyone who could view, the people and groups picked,
 * and Save. `current` reads the item's viewers (from the editor's meta, or a fresh load from a list card).
 */
export class ShareModel {
  readonly #users = signal<Person[]>([]);
  readonly #picked = signal<Person[]>([]);
  readonly #groups = signal<string[]>([]);
  readonly #initial = signal<Viewers>({ users: [], groups: [] });
  readonly #status = signal<ShareStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly query = signal('');

  /** Users not yet picked whose name contains the search text; none until something is typed. */
  readonly matches: ReadonlySignal<Person[]> = computed(() => {
    const text = this.query.value.trim().toLowerCase();
    if (!text) return [];
    const picked = new Set(this.#picked.value.map((u) => u.id));
    return this.#users.value
      .filter((u) => !picked.has(u.id) && u.displayName.toLowerCase().includes(text))
      .slice(0, MAX_MATCHES);
  });

  /** The owner's groups, then groups shared before the owner left them. */
  readonly groupOptions: ReadonlySignal<GroupOption[]> = computed(() => {
    const mine = [...this.sharer.groups].sort((a, b) => a.localeCompare(b));
    const left = this.#initial.value.groups
      .filter((g) => !mine.includes(g))
      .sort((a, b) => a.localeCompare(b));
    return [
      ...mine.map((name) => ({ name, mine: true })),
      ...left.map((name) => ({ name, mine: false })),
    ];
  });

  readonly changed: ReadonlySignal<boolean> = computed(() => {
    const initial = this.#initial.value;
    const same = (a: readonly (string | number)[], b: readonly (string | number)[]) =>
      a.length === b.length && a.every((x) => b.includes(x));
    return !(
      same(
        this.#picked.value.map((u) => u.id),
        initial.users.map((u) => u.id),
      ) && same(this.#groups.value, initial.groups)
    );
  });

  constructor(
    private readonly current: () => Promise<Viewers>,
    private readonly save: (viewers: ViewerSet) => Promise<Outcome<unknown>>,
    private readonly sharer: Sharer,
    private readonly users: () => Promise<Person[]> = listUsers,
  ) {}

  get status(): ReadonlySignal<ShareStatus> {
    return this.#status;
  }
  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }
  get picked(): ReadonlySignal<Person[]> {
    return this.#picked;
  }
  get groups(): ReadonlySignal<string[]> {
    return this.#groups;
  }

  /** Reads who could view and who does; the owner is never offered. */
  async load(): Promise<void> {
    this.#status.value = 'loading';
    const outcome = await attempt(() => Promise.all([this.users(), this.current()]));
    batch(() => {
      if (!outcome.ok) {
        this.#status.value = 'error';
        this.#error.value = outcome.message;
        return;
      }
      const [users, viewers] = outcome.value;
      this.#users.value = users.filter((u) => u.id !== this.sharer.id);
      this.#initial.value = viewers;
      this.#picked.value = viewers.users;
      this.#groups.value = viewers.groups;
      this.#status.value = 'ready';
      this.#error.value = null;
    });
  }

  add(user: Person): void {
    if (this.#picked.peek().some((u) => u.id === user.id)) return;
    batch(() => {
      this.#picked.value = [...this.#picked.peek(), user];
      this.query.value = '';
    });
  }

  remove(id: number): void {
    this.#picked.value = this.#picked.peek().filter((u) => u.id !== id);
  }

  toggleGroup(name: string): void {
    const groups = this.#groups.peek();
    this.#groups.value = groups.includes(name)
      ? groups.filter((g) => g !== name)
      : [...groups, name];
  }

  /** Saves the picked people and groups; a failure stays in the dialog. */
  async submit(): Promise<Outcome<unknown>> {
    const outcome = await this.save({
      userIds: this.#picked.peek().map((u) => u.id),
      groups: this.#groups.peek(),
    });
    this.#error.value = outcome.ok ? null : outcome.message;
    return outcome;
  }
}
