import {
  suggestionsOf,
  type ReplanPosition,
  type Suggestion,
  type SuggestionKind,
} from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import type { ScheduleSetup } from './schedule-setup.model';

/** The way to adjust just applied, for its notice and Undo (A14). */
export interface AppliedAdjustment {
  groupId: string;
  title: string;
  /** Why an Undo from the notice was refused. */
  error: string | null;
}

/**
 * The ways to adjust an off-plan schedule in the live view (Docs/Specs/schedule-adjust-view.md §1): the suggestions,
 * the one selected, applying one and undoing it. They are a radio group (Docs/Specs/schedule-incident-panel.md §10):
 * one is always selected, the default at first. Only a way other than the default is previewed, laid over the page; the
 * default is the forecast the page already shows. The suggestions are worked out from the schedule, its actuals and its
 * forecast, so again only when a push brings new data, never on the page's clock: suggestion C runs generation's
 * search.
 */
export class WaysToAdjust {
  readonly #kind = signal<SuggestionKind | null>(null);
  readonly #applying = signal(false);
  readonly #error = signal<{ kind: SuggestionKind; message: string } | null>(null);
  readonly #applied = signal<AppliedAdjustment | null>(null);
  readonly #suggestions = computed(() => {
    const detail = this.setup.detail.value;
    const actuals = this.setup.actuals.value;
    const forecast = this.setup.forecast.value;
    if (!detail || !actuals || !forecast || forecast.plan.state !== 'off') return [];
    return this.suggest({
      detail,
      actuals,
      forecast,
      now: new Date(this.clock()).toISOString(),
    });
  });
  // Looked up, not held: once the chosen kind is no longer offered, the default is the one selected.
  readonly #selected = computed(() => {
    const all = this.#suggestions.value;
    return all.find((s) => s.kind === this.#kind.value) ?? all.find((s) => s.isDefault) ?? null;
  });
  readonly #selectedKind = computed(() => this.#selected.value?.kind ?? null);
  readonly #previewing = computed(() => {
    const s = this.#selected.value;
    return s && !s.isDefault ? s : null;
  });
  readonly #canApply = computed(() => {
    const d = this.setup.detail.value;
    return d?.status === 'live' && d.can.setPosition;
  });

  constructor(
    private readonly setup: ScheduleSetup,
    private readonly suggest: typeof suggestionsOf = suggestionsOf,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The ways to adjust, the default first; none while on plan (A6c). */
  get suggestions(): ReadonlySignal<Suggestion[]> {
    return this.#suggestions;
  }
  /** The kind selected: the default's until another is chosen; null while there are none. */
  get selected(): ReadonlySignal<SuggestionKind | null> {
    return this.#selectedKind;
  }
  /** The selected way when it is not the default: what is laid over the page. Null for the default's forecast. */
  get previewing(): ReadonlySignal<Suggestion | null> {
    return this.#previewing;
  }
  /** Any member while Live (Z4). */
  get canApply(): ReadonlySignal<boolean> {
    return this.#canApply;
  }
  get applying(): ReadonlySignal<boolean> {
    return this.#applying;
  }
  /** Why the last Apply was refused, and of which suggestion. */
  get error(): ReadonlySignal<{ kind: SuggestionKind; message: string } | null> {
    return this.#error;
  }
  get applied(): ReadonlySignal<AppliedAdjustment | null> {
    return this.#applied;
  }

  /** Selects a suggestion, which previews it unless it is the default. Choosing the selected one changes nothing. */
  preview(kind: SuggestionKind): void {
    this.#kind.value = kind;
  }

  /**
   * Applies a suggestion: its whole slot list, and only the positions it changes on those slots. The server clears the
   * names on slots the new list drops. A refusal fetches the plan again, so the next try starts from it.
   */
  async apply(kind: SuggestionKind): Promise<void> {
    const detail = this.setup.detail.peek();
    const s = this.#suggestions.peek().find((x) => x.kind === kind);
    if (this.#applying.peek() || !detail || !s) return;
    const count = s.slots.length;
    const key = (p: { slotNo: number; role: string }) => `${p.slotNo}:${p.role}`;
    const now = new Map(detail.positions.map((p) => [key(p), p.userId]));
    const next = new Map(s.positions.map((p) => [key(p), p.userId]));
    const positions: ReplanPosition[] = [
      ...s.positions.filter((p) => p.slotNo <= count && now.get(key(p)) !== p.userId),
      ...detail.positions
        .filter((p) => p.slotNo <= count && !next.has(key(p)))
        .map((p) => ({ slotNo: p.slotNo, role: p.role, userId: null })),
    ];
    this.#applying.value = true;
    const outcome = await this.setup.replan({
      suggestion: kind,
      basedOn: detail.lastGroupId,
      slots: s.slots,
      positions,
    });
    if (outcome.ok) {
      batch(() => {
        this.#applying.value = false;
        this.#kind.value = null;
        this.#error.value = null;
        this.#applied.value = { groupId: outcome.value.lastGroupId, title: s.title, error: null };
      });
      return;
    }
    batch(() => {
      this.#applying.value = false;
      this.#error.value = { kind, message: outcome.message };
    });
    await this.setup.refresh();
  }

  /** Undoes the way just applied; a refusal stays on the notice. */
  async undoApplied(): Promise<void> {
    const applied = this.#applied.peek();
    if (!applied) return;
    const outcome = await this.setup.undo(applied.groupId);
    this.#applied.value = outcome.ok ? null : { ...applied, error: outcome.message };
  }

  dismiss(): void {
    this.#applied.value = null;
  }
}
