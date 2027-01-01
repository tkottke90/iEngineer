import {
  checkPlan,
  type ApplyPlanRequest,
  type HandSetStatus,
  type ScheduleActuals,
  type ScheduleCorrectionKey,
  type ScheduleCorrectionRequest,
  type ScheduleLinkChoice,
  type ScheduleLinkRequest,
  type MySchedulePatch,
  type PlanCheck,
  type PositionAnswer,
  type PositionRole,
  type ReplanRequest,
  type ScheduleChangeGroup,
  type ScheduleDetail,
  type ScheduleForecast,
  type SchedulePosition,
  type ScheduleSettingsPatch,
  type DiscordDestination,
  type ScheduleAlertsStatus,
} from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import {
  applySchedulePlan,
  getScheduleActuals,
  getScheduleForecast,
  getScheduleAlerts,
  setScheduleChannel,
  copySchedule,
  deleteSchedule,
  endScheduleRace,
  goLiveSchedule,
  linkSchedule,
  listLinkSessions,
  unlinkSchedule,
  getSchedule,
  listScheduleChanges,
  removeScheduleCorrection,
  removeScheduleMember,
  restoreSchedulePositions,
  replanSchedule,
  setScheduleCorrection,
  setSchedulePin,
  setSchedulePosition,
  setScheduleStatus,
  undoScheduleChange,
  updateMyScheduleSettings,
  updateSchedule,
} from '@/services/schedules.service';
import { scheduleSignals, type ScheduleSignals } from '@/services/schedule-live.service';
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
  setSchedulePosition: typeof setSchedulePosition;
  updateMyScheduleSettings: typeof updateMyScheduleSettings;
  undoScheduleChange: typeof undoScheduleChange;
  restoreSchedulePositions: typeof restoreSchedulePositions;
  applySchedulePlan: typeof applySchedulePlan;
  replanSchedule: typeof replanSchedule;
  listLinkSessions: typeof listLinkSessions;
  linkSchedule: typeof linkSchedule;
  unlinkSchedule: typeof unlinkSchedule;
  goLiveSchedule: typeof goLiveSchedule;
  endScheduleRace: typeof endScheduleRace;
  getScheduleActuals: typeof getScheduleActuals;
  getScheduleForecast: typeof getScheduleForecast;
  setScheduleCorrection: typeof setScheduleCorrection;
  removeScheduleCorrection: typeof removeScheduleCorrection;
  setSchedulePin: typeof setSchedulePin;
  getScheduleAlerts: typeof getScheduleAlerts;
  setScheduleChannel: typeof setScheduleChannel;
}

const SERVICE: ScheduleSetupApi = {
  getSchedule,
  updateSchedule,
  setScheduleStatus,
  removeScheduleMember,
  copySchedule,
  deleteSchedule,
  listScheduleChanges,
  setSchedulePosition,
  updateMyScheduleSettings,
  undoScheduleChange,
  restoreSchedulePositions,
  applySchedulePlan,
  replanSchedule,
  listLinkSessions,
  linkSchedule,
  unlinkSchedule,
  goLiveSchedule,
  endScheduleRace,
  getScheduleActuals,
  getScheduleForecast,
  setScheduleCorrection,
  removeScheduleCorrection,
  setSchedulePin,
  getScheduleAlerts,
  setScheduleChannel,
};

/**
 * Someone else's change that replaced one of the caller's (S5, Docs/Specs/schedule-undo-live.md §3), with why an Undo
 * from it was refused, if it was.
 */
export interface OverwriteNotice {
  group: ScheduleChangeGroup;
  error: string | null;
}

const MAX_NOTICES = 5;

/** Who a position write took off a position, for the notice (SU2). */
export interface Replacement {
  slotNo: number;
  role: PositionRole;
  userId: number;
}

/** What the next load of the race fetches, and actuals already in hand to show with its forecast. */
interface RaceWant {
  actuals: boolean;
  forecast: boolean;
  answered: ScheduleActuals | null;
}

interface PendingWrite {
  seq: number;
  userId: number | null;
}

const positionKey = (slotNo: number, role: PositionRole) => `${slotNo}:${role}`;

export type ScheduleSetupStatus = 'loading' | 'ready' | 'error';

/**
 * Two runs of the history as one (Docs/Specs/schedule-undo-live.md, Deviations): each group once, the incoming copy
 * kept as the fresher, newest first.
 */
export function mergeGroups(
  current: readonly ScheduleChangeGroup[],
  incoming: readonly ScheduleChangeGroup[],
): ScheduleChangeGroup[] {
  const byId = new Map(current.map((g) => [g.id, g]));
  for (const g of incoming) byId.set(g.id, g);
  // Ids are decimal bigint strings: a longer one is larger, and equal lengths compare as text ('30' after '9').
  return [...byId.values()].sort(
    (a, b) => b.id.length - a.id.length || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0),
  );
}

/**
 * One schedule's page (Docs/Specs/schedule-core.md §3, schedule-signup.md §4): the schedule as last saved, its change
 * log, signup and the owner's actions. A refused settings save keeps the saved schedule and returns the server's
 * message for the Setup drawer to show (Docs/Specs/schedule-setup-drawer.md §2).
 *
 * Positions show the server's last answer with the caller's unanswered taps laid over it, so a tap shows at once, a
 * refused one falls back to the server's value, and a slow answer never undoes a newer tap.
 */
export class ScheduleSetup {
  readonly #detail = signal<ScheduleDetail | null>(null);
  readonly #status = signal<ScheduleSetupStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly #groups = signal<ScheduleChangeGroup[]>([]);
  readonly #next = signal<string | null>(null);
  readonly #editable = computed(() => this.#detail.value?.can.editSetup ?? false);
  readonly #hasMore = computed(() => this.#next.value !== null);
  readonly #pending = signal<ReadonlyMap<string, PendingWrite>>(new Map());
  readonly #replaced = signal<Replacement | null>(null);
  readonly #positionError = signal<string | null>(null);
  #seq = 0;
  #appliedSeq = 0;
  readonly #positions = computed(() => {
    const d = this.#detail.value;
    if (!d) return [];
    const byKey = new Map(d.positions.map((p) => [positionKey(p.slotNo, p.role), p]));
    for (const [key, write] of this.#pending.value) {
      const [slot, role] = key.split(':');
      if (write.userId === null) byKey.delete(key);
      else {
        byKey.set(key, { slotNo: Number(slot), role: role as PositionRole, userId: write.userId });
      }
    }
    return [...byKey.values()].sort((a, b) => a.slotNo - b.slotNo || a.role.localeCompare(b.role));
  });
  /** Pin taps not yet answered, by slot (Docs/Specs/schedule-locks-pins.md §3). */
  readonly #pendingPins = signal<ReadonlyMap<number, { seq: number; pinned: boolean }>>(new Map());
  readonly #pins = computed(() => {
    const pinned = new Set(this.#detail.value?.pins ?? []);
    for (const [slotNo, write] of this.#pendingPins.value) {
      if (write.pinned) pinned.add(slotNo);
      else pinned.delete(slotNo);
    }
    return [...pinned].sort((a, b) => a - b);
  });
  readonly #check = computed(() => {
    const d = this.#detail.value;
    return d
      ? checkPlan({ settings: d, members: d.members, positions: this.#positions.value })
      : null;
  });

  readonly #notices = signal<OverwriteNotice[]>([]);
  /** What happened in the linked Race session; null until fetched (Docs/Specs/schedule-actuals.md §3). */
  readonly #actuals = signal<ScheduleActuals | null>(null);
  /** The race re-projected (Docs/Specs/schedule-live-view.md §1); null until fetched. */
  readonly #forecast = signal<ScheduleForecast | null>(null);
  readonly #forecastStale = signal(false);
  /** Whether alerts are sent and who acknowledged (Docs/Specs/discord-schedule-alerts.md §2); null until fetched. */
  readonly #alerts = signal<ScheduleAlertsStatus | null>(null);
  /** The race's one load at a time, and what is asked of the next (Docs/Specs/schedule-repair-stop-live.md §4). */
  #raceLoading: Promise<void> | null = null;
  #want: RaceWant = { actuals: false, forecast: false, answered: null };
  #refreshing: Promise<void> | null = null;
  #again = false;

  constructor(
    readonly id: number,
    private readonly api: ScheduleSetupApi = SERVICE,
    private readonly signals: ScheduleSignals = scheduleSignals,
  ) {}

  /**
   * Follows the schedule's live room (Docs/Specs/schedule-undo-live.md §3): a change elsewhere, or a tab shown again,
   * fetches the schedule and its newer history. Returns the stop.
   */
  watch(): () => void {
    const stop = this.signals.subscribe(
      this.id,
      (lastGroupId) => {
        if (lastGroupId !== this.#detail.peek()?.lastGroupId) void this.refresh();
      },
      () => void this.#loadRace(),
      () => void this.loadAlerts(),
    );
    // Kept rather than looked up again: Preact runs an unmount's cleanup on a timer, which can fire after the
    // document is gone (a test environment torn down).
    const doc = document;
    const shown = () => {
      if (doc.visibilityState !== 'visible') return;
      void this.refresh();
      void this.#loadRace();
      void this.loadAlerts();
    };
    doc.addEventListener('visibilitychange', shown);
    return () => {
      stop();
      doc.removeEventListener('visibilitychange', shown);
    };
  }

  /**
   * Fetches the schedule and the history newer than the newest group shown. One fetch runs at a time; asking during
   * one queues exactly one more, so nothing that arrived meanwhile is missed. Unanswered position taps stay laid over
   * the fetched positions.
   */
  refresh(): Promise<void> {
    if (this.#refreshing) {
      this.#again = true;
      return this.#refreshing;
    }
    this.#refreshing = (async () => {
      do {
        this.#again = false;
        await this.#fetchNewer();
      } while (this.#again);
    })().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  async #fetchNewer(): Promise<void> {
    const detail = await attemptSchedule(() => this.api.getSchedule(this.id));
    if (!detail.ok) {
      batch(() => {
        this.#status.value = 'error';
        this.#error.value = detail.message;
      });
      return;
    }
    const moved = detail.value.lastGroupId !== this.#detail.peek()?.lastGroupId;
    this.#detail.value = detail.value;
    // A plan change moves the forecast.
    if (moved) {
      void this.loadForecast();
      void this.loadAlerts();
    }
    const newest = this.#groups.peek()[0]?.id;
    const page = await attemptSchedule(() =>
      this.api.listScheduleChanges(this.id, newest === undefined ? {} : { after: newest }),
    );
    if (!page.ok) return;
    this.#notice(page.value.groups, detail.value.you);
    batch(() => {
      // More newer groups than one page: start the history again from the newest page, as on a first load.
      if (newest === undefined || page.value.next !== null) {
        this.#groups.value = page.value.groups;
        this.#next.value = page.value.next;
      } else {
        // Merged, not prepended: a tap's own reload can land first with the same groups.
        this.#groups.value = mergeGroups(this.#groups.peek(), page.value.groups);
      }
    });
  }

  get detail(): ReadonlySignal<ScheduleDetail | null> {
    return this.#detail;
  }
  get status(): ReadonlySignal<ScheduleSetupStatus> {
    return this.#status;
  }
  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }
  /** The history by change group, newest first. */
  get groups(): ReadonlySignal<ScheduleChangeGroup[]> {
    return this.#groups;
  }
  get hasMoreChanges(): ReadonlySignal<boolean> {
    return this.#hasMore;
  }
  /** The positions as the caller sees them: the server's, with their own unanswered taps applied. */
  get positions(): ReadonlySignal<SchedulePosition[]> {
    return this.#positions;
  }
  /** The pinned slots, with taps not yet answered laid over them. */
  get pins(): ReadonlySignal<number[]> {
    return this.#pins;
  }
  /** What the plan breaks and misses, its totals and progress (`checkPlan`), updated on every tap. */
  get check(): ReadonlySignal<PlanCheck | null> {
    return this.#check;
  }
  /** The member the caller's last position write replaced, until dismissed. */
  get replaced(): ReadonlySignal<Replacement | null> {
    return this.#replaced;
  }
  /** Why the last position write was refused. */
  get positionError(): ReadonlySignal<string | null> {
    return this.#positionError;
  }
  /** Changes by others that replaced the caller's since the page opened, newest first (S5). */
  get notices(): ReadonlySignal<OverwriteNotice[]> {
    return this.#notices;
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
    if (outcome.ok) {
      await Promise.all([this.#loadChanges(), this.#loadRace(), this.loadAlerts()]);
    }
  }

  get alerts(): ReadonlySignal<ScheduleAlertsStatus | null> {
    return this.#alerts;
  }

  /** A failed fetch keeps what is shown. */
  async loadAlerts(): Promise<void> {
    const outcome = await attemptSchedule(() => this.api.getScheduleAlerts(this.id));
    if (outcome.ok) this.#alerts.value = outcome.value;
  }

  /** Where the alerts post; the owner's (Docs/Specs/discord-schedule-alerts.md §2). */
  async setChannel(destination: DiscordDestination | null): Promise<Outcome<ScheduleDetail>> {
    const outcome = await this.#apply(() => this.api.setScheduleChannel(this.id, destination));
    if (outcome.ok) await this.loadAlerts();
    return outcome;
  }

  /** The actuals and the forecast made from them, together. */
  #loadRace(): Promise<void> {
    return this.#fetchRace({ actuals: true, forecast: true });
  }

  /** The race's actuals, once a session is linked. */
  get actuals(): ReadonlySignal<ScheduleActuals | null> {
    return this.#actuals;
  }

  /** The race re-projected from what happened, once a session is linked. */
  get forecast(): ReadonlySignal<ScheduleForecast | null> {
    return this.#forecast;
  }

  /** Whether the last forecast fetch failed: the forecast shown is the one before it. */
  get forecastStale(): ReadonlySignal<boolean> {
    return this.#forecastStale;
  }

  /** Fetches the forecast again, for a change that moves only the plan. */
  loadForecast(): Promise<void> {
    return this.#fetchRace({ actuals: false, forecast: true });
  }

  /**
   * Fetches what is asked of a linked schedule's race, the actuals and the forecast at once, and shows them together:
   * a reader never sees new actuals with the forecast of the old ones. One load at a time; asking during one adds to
   * the next, which runs after it, so answers land in order. A failed fetch keeps what is shown, the forecast marked
   * stale. `answered` is actuals already in hand (a correction's answer), shown with the next forecast.
   */
  #fetchRace(ask: Partial<RaceWant>): Promise<void> {
    if (this.#detail.peek()?.link.state !== 'linked') {
      if (ask.answered) this.#actuals.value = ask.answered;
      return Promise.resolve();
    }
    this.#want = {
      actuals: this.#want.actuals || Boolean(ask.actuals),
      forecast: this.#want.forecast || Boolean(ask.forecast),
      answered: ask.answered ?? this.#want.answered,
    };
    if (this.#raceLoading) return this.#raceLoading;
    this.#raceLoading = (async () => {
      while (this.#want.actuals || this.#want.forecast) {
        const want = this.#want;
        this.#want = { actuals: false, forecast: false, answered: null };
        const [actuals, forecast] = await Promise.all([
          want.actuals ? attemptSchedule(() => this.api.getScheduleActuals(this.id)) : null,
          want.forecast ? attemptSchedule(() => this.api.getScheduleForecast(this.id)) : null,
        ]);
        batch(() => {
          if (actuals?.ok) this.#actuals.value = actuals.value;
          else if (want.answered) this.#actuals.value = want.answered;
          if (forecast) {
            if (forecast.ok) this.#forecast.value = forecast.value;
            this.#forecastStale.value = !forecast.ok;
          }
        });
      }
    })().finally(() => {
      this.#raceLoading = null;
    });
    return this.#raceLoading;
  }

  /** Corrects one recorded value of the race (Docs/Specs/schedule-corrections.md §3); the answer is the actuals. */
  correct(body: ScheduleCorrectionRequest): Promise<Outcome<ScheduleActuals>> {
    return this.#applyActuals(() => this.api.setScheduleCorrection(this.id, body));
  }

  /** Puts a corrected value back to what telemetry recorded. */
  uncorrect(key: ScheduleCorrectionKey): Promise<Outcome<ScheduleActuals>> {
    return this.#applyActuals(() => this.api.removeScheduleCorrection(this.id, key));
  }

  async #applyActuals(run: () => Promise<ScheduleActuals>): Promise<Outcome<ScheduleActuals>> {
    const outcome = await attemptSchedule(run);
    if (outcome.ok) {
      await Promise.all([
        this.#loadChanges(),
        this.#fetchRace({ forecast: true, answered: outcome.value }),
      ]);
    }
    return outcome;
  }

  /** Saves settings. On failure the saved values stay and the outcome says why. */
  async save(patch: ScheduleSettingsPatch): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.updateSchedule(this.id, patch));
  }

  async setStatus(status: HandSetStatus): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.setScheduleStatus(this.id, status));
  }

  async removeMember(userId: number): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.removeScheduleMember(this.id, userId));
  }

  /** Sets (or, with null, clears) one position, showing it at once. A refusal puts the position back. */
  /** Pins or unpins a slot at once, putting it back if the server refuses (Docs/Specs/schedule-locks-pins.md §3). */
  async setPin(slotNo: number, pinned: boolean): Promise<Outcome<ScheduleDetail>> {
    const seq = ++this.#seq;
    this.#pendingPins.value = new Map(this.#pendingPins.peek()).set(slotNo, { seq, pinned });
    const outcome = await attemptSchedule(() => this.api.setSchedulePin(this.id, slotNo, pinned));
    batch(() => {
      const pending = new Map(this.#pendingPins.peek());
      if (pending.get(slotNo)?.seq === seq) pending.delete(slotNo);
      this.#pendingPins.value = pending;
      if (!outcome.ok) {
        this.#positionError.value = outcome.message;
        return;
      }
      this.#positionError.value = null;
      this.#detail.value = outcome.value;
    });
    if (outcome.ok) await this.#loadChanges();
    return outcome;
  }

  async setPosition(
    slotNo: number,
    role: PositionRole,
    userId: number | null,
  ): Promise<Outcome<PositionAnswer>> {
    const key = positionKey(slotNo, role);
    const seq = ++this.#seq;
    this.#pending.value = new Map(this.#pending.peek()).set(key, { seq, userId });
    const outcome = await attemptSchedule(() =>
      this.api.setSchedulePosition(this.id, slotNo, role, userId),
    );
    batch(() => {
      const pending = new Map(this.#pending.peek());
      if (pending.get(key)?.seq === seq) pending.delete(key);
      this.#pending.value = pending;
      if (!outcome.ok) {
        this.#positionError.value = outcome.message;
        return;
      }
      this.#positionError.value = null;
      this.#takePositions(key, seq, outcome.value.positions);
      const { replaced } = outcome.value;
      this.#replaced.value = replaced === null ? null : { slotNo, role, userId: replaced };
    });
    if (outcome.ok) await this.#loadChanges();
    return outcome;
  }

  dismissReplaced(): void {
    this.#replaced.value = null;
  }

  /** Saves the caller's own availability, preferences or alert lead time. */
  saveMine(patch: MySchedulePatch): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.updateMyScheduleSettings(this.id, patch));
  }

  /** Reverts one change group; the schedule and history come back as they are afterwards. */
  undo(groupId: string): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.undoScheduleChange(this.id, groupId));
  }

  /** Puts every position back to how it was right after group `to`. */
  restore(to: string): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.restoreSchedulePositions(this.id, to));
  }

  /** The owner's live sessions to link to (Docs/Specs/schedule-session-link.md §1). */
  linkSessions(): Promise<Outcome<ScheduleLinkChoice[]>> {
    return attemptSchedule(() => this.api.listLinkSessions(this.id));
  }

  /** Links to a live session now, or arms for the owner's next session on race day. */
  link(body: ScheduleLinkRequest): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.linkSchedule(this.id, body));
  }

  /** Cancels an armed link or unlinks. */
  unlink(): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.unlinkSchedule(this.id));
  }

  goLive(): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.goLiveSchedule(this.id));
  }

  /** Ends the race, with the name the owner typed (L6). */
  endRace(name: string): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.endScheduleRace(this.id, name));
  }

  /** Applies a generated plan as one change group that can be undone (Docs/Specs/schedule-generate.md §3). */
  applyPlan(body: ApplyPlanRequest): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.applySchedulePlan(this.id, body));
  }

  /** Applies a way to adjust (Docs/Specs/schedule-adjust-view.md §1); the answer is the re-planned schedule. */
  replan(body: ReplanRequest): Promise<Outcome<ScheduleDetail>> {
    return this.#apply(() => this.api.replanSchedule(this.id, body));
  }

  /** Undoes the change a notice is about; a refusal stays on the notice, a success removes it. */
  async undoFromNotice(groupId: string): Promise<void> {
    const outcome = await this.undo(groupId);
    this.#notices.value = outcome.ok
      ? this.#notices.peek().filter((n) => n.group.id !== groupId)
      : this.#notices
          .peek()
          .map((n) => (n.group.id === groupId ? { ...n, error: outcome.message } : n));
  }

  dismissNotice(groupId: string): void {
    this.#notices.value = this.#notices.peek().filter((n) => n.group.id !== groupId);
  }

  /** Raises a notice for each newly arrived group by someone else that replaced one of the caller's. */
  #notice(arrived: readonly ScheduleChangeGroup[], you: number): void {
    const shown = this.#notices.peek();
    const fresh = arrived.filter(
      (g) =>
        g.byUserId !== you &&
        g.overwrote.some((o) => o.userId === you) &&
        !shown.some((n) => n.group.id === g.id),
    );
    if (fresh.length === 0) return;
    this.#notices.value = [...fresh.map((group) => ({ group, error: null })), ...shown].slice(
      0,
      MAX_NOTICES,
    );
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
    const outcome = await attemptSchedule(() => this.api.listScheduleChanges(this.id, { before }));
    if (!outcome.ok) return;
    batch(() => {
      // Merged, not appended: a reload meanwhile can already hold some of this page.
      this.#groups.value = mergeGroups(this.#groups.peek(), outcome.value.groups);
      this.#next.value = outcome.value.next;
    });
  }

  /**
   * Takes the positions a write answered with. An answer older than one already taken is out of date for every
   * position but its own, so only that one is taken from it.
   */
  #takePositions(key: string, seq: number, answered: SchedulePosition[]): void {
    const d = this.#detail.peek();
    if (!d) return;
    let positions = answered;
    if (seq < this.#appliedSeq) {
      const own = answered.filter((p) => positionKey(p.slotNo, p.role) === key);
      positions = [...d.positions.filter((p) => positionKey(p.slotNo, p.role) !== key), ...own];
    } else {
      this.#appliedSeq = seq;
    }
    this.#detail.value = { ...d, positions };
  }

  async #apply(run: () => Promise<ScheduleDetail>): Promise<Outcome<ScheduleDetail>> {
    const outcome = await attemptSchedule(run);
    if (outcome.ok) {
      this.#detail.value = outcome.value;
      // The plan changed, and the push that follows carries the group this answer already has.
      await Promise.all([this.#loadChanges(), this.loadForecast()]);
    }
    return outcome;
  }

  // The newest page; a failure keeps the history shown, which is only a record.
  async #loadChanges(): Promise<void> {
    const outcome = await attemptSchedule(() => this.api.listScheduleChanges(this.id));
    if (!outcome.ok) return;
    batch(() => {
      this.#groups.value = outcome.value.groups;
      this.#next.value = outcome.value.next;
    });
  }
}
