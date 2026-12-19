import type { ScheduleDetail, ScheduleListItem } from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { ApiError } from '@/services/api';
import { copySchedule, createSchedule, listSchedules } from '@/services/schedules.service';
import type { Outcome } from './overlay-list.model';

export type ScheduleListStatus = 'loading' | 'ready' | 'error';

export interface ScheduleListApi {
  listSchedules: typeof listSchedules;
  createSchedule: typeof createSchedule;
  copySchedule: typeof copySchedule;
}

const SERVICE: ScheduleListApi = { listSchedules, createSchedule, copySchedule };

/** What a failed schedule request means to the user: the server's own words when it gave some. */
export function scheduleError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.serverMessage) return error.serverMessage;
    if (error.status === 404) return 'That schedule no longer exists';
  }
  return "Couldn't reach the server";
}

/** A request as an outcome: its answer, or what went wrong in the user's words. */
export async function attemptSchedule<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, message: scheduleError(error) };
  }
}

/** What the list tells the member after New or Copy (P16), and which schedule it is about. */
export interface ScheduleNotice {
  id: number;
  title: string;
  body: string;
}

/** The member's schedules and the list's actions (P12–P16). */
export class ScheduleList {
  readonly #items = signal<ScheduleListItem[]>([]);
  readonly #status = signal<ScheduleListStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly #notice = signal<ScheduleNotice | null>(null);

  // The schedule just made stays first until the notice goes, as P16 asks, wherever its status sorts.
  readonly #ordered = computed(() => {
    const items = this.#items.value;
    const fresh = this.#notice.value?.id;
    const first = items.find((i) => i.id === fresh);
    return first ? [first, ...items.filter((i) => i !== first)] : items;
  });

  constructor(private readonly api: ScheduleListApi = SERVICE) {}

  get items(): ReadonlySignal<ScheduleListItem[]> {
    return this.#ordered;
  }

  get status(): ReadonlySignal<ScheduleListStatus> {
    return this.#status;
  }

  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }

  get notice(): ReadonlySignal<ScheduleNotice | null> {
    return this.#notice;
  }

  /** Reads the list; a failure keeps the schedules already shown and says why. */
  async load(): Promise<void> {
    if (this.#status.peek() === 'error') this.#status.value = 'loading';
    const outcome = await attemptSchedule(() => this.api.listSchedules());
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

  /** Makes an empty Draft, shows it first and says what to do next. */
  async create(): Promise<Outcome<ScheduleDetail>> {
    const outcome = await attemptSchedule(() => this.api.createSchedule());
    if (outcome.ok) {
      await this.load();
      this.#notice.value = {
        id: outcome.value.id,
        title: 'Created a Draft.',
        body: 'Next: set the event, duration, stint length and rules, then share the link.',
      };
    }
    return outcome;
  }

  /** Copies a schedule the member owns (P11), shows the copy first and says what came across. */
  async copy(item: Pick<ScheduleListItem, 'id' | 'name'>): Promise<Outcome<ScheduleDetail>> {
    const outcome = await attemptSchedule(() => this.api.copySchedule(item.id));
    if (outcome.ok) {
      await this.load();
      this.#notice.value = {
        id: outcome.value.id,
        title: `Copied "${item.name}" as a Draft.`,
        body: 'Settings, rules and the stint plan came across. Drivers, signups, actuals and history did not. Share the new link to invite people.',
      };
    }
    return outcome;
  }

  dismiss(): void {
    this.#notice.value = null;
  }
}
