import type {
  HandSetStatus,
  ScheduleChange,
  ScheduleDetail,
  ScheduleSettingKey,
  ScheduleSettingsPatch,
} from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import {
  copySchedule,
  deleteSchedule,
  getSchedule,
  listScheduleChanges,
  removeScheduleMember,
  setScheduleStatus,
  updateSchedule,
} from '@/services/schedules.service';
import type { Outcome } from './overlay-list.model';
import { attemptSchedule } from './schedule-list.model';

export interface ScheduleSetupApi {
  getSchedule: typeof getSchedule;
  updateSchedule: typeof updateSchedule;
  setScheduleStatus: typeof setScheduleStatus;
  removeScheduleMember: typeof removeScheduleMember;
  copySchedule: typeof copySchedule;
  deleteSchedule: typeof deleteSchedule;
  listScheduleChanges: typeof listScheduleChanges;
}

const SERVICE: ScheduleSetupApi = {
  getSchedule,
  updateSchedule,
  setScheduleStatus,
  removeScheduleMember,
  copySchedule,
  deleteSchedule,
  listScheduleChanges,
};

export type ScheduleSetupStatus = 'loading' | 'ready' | 'error';

/**
 * One schedule's setup page (Docs/Specs/schedule-core.md §3, Setup): the schedule as last saved, its change log, and
 * the owner's actions. A failed save keeps the saved schedule and puts the server's message on that field, and counts
 * the failure in `failures`, so that field (and no other) drops the draft the server did not take.
 */
export class ScheduleSetup {
  readonly #detail = signal<ScheduleDetail | null>(null);
  readonly #status = signal<ScheduleSetupStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly #fieldErrors = signal<Partial<Record<ScheduleSettingKey, string>>>({});
  readonly #failures = signal<Partial<Record<ScheduleSettingKey, number>>>({});
  readonly #changes = signal<ScheduleChange[]>([]);
  readonly #next = signal<string | null>(null);
  readonly #editable = computed(() => this.#detail.value?.can.editSetup ?? false);
  readonly #hasMore = computed(() => this.#next.value !== null);

  constructor(
    readonly id: number,
    private readonly api: ScheduleSetupApi = SERVICE,
  ) {}

  get detail(): ReadonlySignal<ScheduleDetail | null> {
    return this.#detail;
  }
  get status(): ReadonlySignal<ScheduleSetupStatus> {
    return this.#status;
  }
  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }
  get fieldErrors(): ReadonlySignal<Partial<Record<ScheduleSettingKey, string>>> {
    return this.#fieldErrors;
  }
  /** Failed saves per field, for a field to reset to the saved value (its key). */
  get failures(): ReadonlySignal<Partial<Record<ScheduleSettingKey, number>>> {
    return this.#failures;
  }
  get changes(): ReadonlySignal<ScheduleChange[]> {
    return this.#changes;
  }
  get hasMoreChanges(): ReadonlySignal<boolean> {
    return this.#hasMore;
  }
  /** Whether the caller may change the setup: the owner, while the schedule is not completed. */
  get editable(): ReadonlySignal<boolean> {
    return this.#editable;
  }

  async load(): Promise<void> {
    const outcome = await attemptSchedule(() => this.api.getSchedule(this.id));
    batch(() => {
      if (outcome.ok) {
        this.#detail.value = outcome.value;
        this.#status.value = 'ready';
        this.#error.value = null;
      } else {
        this.#status.value = 'error';
        this.#error.value = outcome.message;
      }
    });
    if (outcome.ok) await this.#loadChanges();
  }

  /** Saves settings. On failure the saved values stay and each field in the patch shows why. */
  async save(patch: ScheduleSettingsPatch): Promise<Outcome<ScheduleDetail>> {
    const keys = Object.keys(patch) as ScheduleSettingKey[];
    const outcome = await attemptSchedule(() => this.api.updateSchedule(this.id, patch));
    batch(() => {
      const errors = { ...this.#fieldErrors.peek() };
      for (const key of keys) {
        if (outcome.ok) delete errors[key];
        else errors[key] = outcome.message;
      }
      this.#fieldErrors.value = errors;
      if (outcome.ok) {
        this.#detail.value = outcome.value;
      } else {
        const failures = { ...this.#failures.peek() };
        for (const key of keys) failures[key] = (failures[key] ?? 0) + 1;
        this.#failures.value = failures;
      }
    });
    if (outcome.ok) await this.#loadChanges();
    return outcome;
  }

  async setStatus(status: HandSetStatus): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.setScheduleStatus(this.id, status));
  }

  async removeMember(userId: number): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.removeScheduleMember(this.id, userId));
  }

  /** A copy of this schedule, owned by the caller (P11); the page opens it. */
  copy(): Promise<Outcome<ScheduleDetail>> {
    return attemptSchedule(() => this.api.copySchedule(this.id));
  }

  remove(): Promise<Outcome<void>> {
    return attemptSchedule(() => this.api.deleteSchedule(this.id));
  }

  /** The next, older page of the change log. */
  async loadMoreChanges(): Promise<void> {
    const before = this.#next.peek();
    if (before === null) return;
    const outcome = await attemptSchedule(() => this.api.listScheduleChanges(this.id, before));
    if (!outcome.ok) return;
    batch(() => {
      this.#changes.value = [...this.#changes.peek(), ...outcome.value.changes];
      this.#next.value = outcome.value.next;
    });
  }

  async #apply(run: () => Promise<ScheduleDetail>): Promise<Outcome<ScheduleDetail>> {
    const outcome = await attemptSchedule(run);
    if (outcome.ok) {
      this.#detail.value = outcome.value;
      await this.#loadChanges();
    }
    return outcome;
  }

  // The newest page; a failure keeps the history shown, which is only a record.
  async #loadChanges(): Promise<void> {
    const outcome = await attemptSchedule(() => this.api.listScheduleChanges(this.id));
    if (!outcome.ok) return;
    batch(() => {
      this.#changes.value = outcome.value.changes;
      this.#next.value = outcome.value.next;
    });
  }
}
