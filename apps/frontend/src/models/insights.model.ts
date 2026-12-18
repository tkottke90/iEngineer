import { definitionToQuery, type ExploreQuery, type LiveScope } from '@iracing-engineer/types';
import { computed, signal } from '@preact/signals';
import {
  EXAMPLE_GROUPS,
  encodeQuery,
  type Example,
} from '@/routes/data-explorer/explore-query.utils';
import { exploreApi, type ExploreApi } from '@/services/explore.service';
import { metricsApi, type MetricsApi, type MetricSummary } from '@/services/metrics.service';
import { ExploreModel } from './explore-query.model';

// Race Control's Insights drawer (Docs/Specs/race-control-insights-drawer.md): pinned tabs of live Data Explorer
// queries, for the car Race Control follows.

/** A tab: a "Live race" example by name, or one of the user's saved metrics by id. */
export type TabId = `preset:${string}` | `metric:${number}`;

export interface PresetTab {
  id: TabId;
  /** Short, for the tab. */
  label: string;
  example: Example;
}

const SHORT_LABELS: Record<string, string> = {
  'Gap to the car ahead': 'Gap ahead',
  'Position battle': 'Battle',
  'Stints compared': 'Stints',
  "Who's fading": 'Fading',
  'Driver pace': 'Driver pace',
};

const LIVE_RACE = EXAMPLE_GROUPS.find((g) => g.label === 'Live race')?.examples ?? [];
export const PRESET_TABS: readonly PresetTab[] = LIVE_RACE.map((example) => ({
  id: `preset:${example.name}`,
  label: SHORT_LABELS[example.name] ?? example.name,
  example,
}));
export const DEFAULT_PINNED: readonly TabId[] = PRESET_TABS.map((t) => t.id);

/** Per browser until the Preferences page (Docs/Notes/preferences.notes.md). */
export const STORAGE_KEY = 'iengineer.race-control.insights';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** localStorage, or nothing when the browser refuses it (private windows, blocked storage). */
function browserStorage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const presetOf = (tab: TabId) => PRESET_TABS.find((t) => t.id === tab);
const metricIdOf = (tab: TabId): number | null =>
  tab.startsWith('metric:') ? Number(tab.slice('metric:'.length)) : null;

function isTabId(v: unknown): v is TabId {
  if (typeof v !== 'string') return false;
  if (v.startsWith('preset:')) return presetOf(v as TabId) !== undefined;
  return /^metric:[1-9]\d*$/.test(v);
}

/**
 * A tab's query for the followed car in the live session (Docs/Specs/race-control-insights-drawer.md §3): a preset as
 * its example, a saved metric for the followed car. Relative picks work around the followed car; with none followed,
 * around the user's own. Null for a metric not loaded (or no longer there).
 */
export function queryFor(
  tab: TabId,
  scope: LiveScope,
  mine: readonly MetricSummary[] | null,
): ExploreQuery | null {
  const around = scope.carIdx === null ? {} : { relativeTo: scope.carIdx };
  const preset = presetOf(tab);
  if (preset) return { ...preset.example.query, sessions: [scope.sessionKey], ...around };
  const id = metricIdOf(tab);
  const metric = mine?.find((m) => m.id === id);
  if (!metric) return null;
  const query = definitionToQuery(metric.definition);
  return {
    ...query,
    sessions: [scope.sessionKey],
    filter: { ...query.filter, cars: ['player'] },
    ...around,
  };
}

export class InsightsModel {
  readonly pinned = signal<TabId[]>([...DEFAULT_PINNED]);
  readonly open = signal<TabId>(DEFAULT_PINNED[0]);
  /** The user's own saved metrics; null until loaded. */
  readonly mine = signal<MetricSummary[] | null>(null);
  readonly mineError = signal(false);
  /** The live session and the car Race Control follows; null with no live session. */
  readonly scope = signal<LiveScope | null>(null);
  /** Whether the drawer is open: nothing runs while it is shut. */
  readonly active = signal(false);
  readonly explore: ExploreModel;

  /** The open tab's query, or null when there is nothing to run. */
  readonly query = computed<ExploreQuery | null>(() => {
    const scope = this.scope.value;
    return scope ? queryFor(this.open.value, scope, this.mine.value) : null;
  });

  private started = false;
  private lastRun: string | null = null;

  constructor(
    api: ExploreApi = exploreApi,
    private readonly metrics: Pick<MetricsApi, 'list'> = metricsApi,
    private readonly storage: Store | null = browserStorage(),
  ) {
    this.explore = new ExploreModel(api);
    this.restore();
  }

  /** A tab's short label and its full title. */
  labelOf(tab: TabId): { label: string; title: string } {
    const preset = presetOf(tab);
    if (preset) return { label: preset.label, title: preset.example.name };
    const metric = this.mine.value?.find((m) => m.id === metricIdOf(tab));
    const name = metric?.name ?? 'Saved metric';
    return { label: name, title: name };
  }

  choose(tab: TabId): void {
    if (!this.pinned.peek().includes(tab)) return;
    this.open.value = tab;
    this.save();
  }

  pin(tab: TabId): void {
    if (this.pinned.peek().includes(tab)) return;
    this.pinned.value = [...this.pinned.peek(), tab];
    this.save();
  }

  /** The last tab stays; unpinning the open one opens the first. */
  unpin(tab: TabId): void {
    const pinned = this.pinned.peek();
    if (!pinned.includes(tab) || pinned.length === 1) return;
    this.pinned.value = pinned.filter((t) => t !== tab);
    if (this.open.peek() === tab) this.open.value = this.pinned.peek()[0];
    this.save();
  }

  /** The user's own metrics, once. A pinned metric no longer there drops out; a failure keeps the tabs. */
  async loadMine(): Promise<void> {
    try {
      const mine = (await this.metrics.list()).filter((m) => m.owned);
      this.mine.value = mine;
      this.mineError.value = false;
      const kept = this.pinned.peek().filter((t) => {
        const id = metricIdOf(t);
        return id === null || mine.some((m) => m.id === id);
      });
      if (kept.length !== this.pinned.peek().length) {
        this.pinned.value = kept.length > 0 ? kept : [...DEFAULT_PINNED];
        if (!this.pinned.peek().includes(this.open.peek())) this.open.value = this.pinned.peek()[0];
        this.save();
      }
    } catch {
      this.mineError.value = true;
    }
  }

  /**
   * Runs the open tab's query while the drawer is open, once per change of tab, session or car. Reads `active` and
   * `query`, so a signal effect that calls it follows them. The first call while open loads the catalogue and the
   * user's metrics.
   */
  sync(): void {
    if (!this.active.value) return;
    const query = this.query.value;
    if (!this.started) {
      this.started = true;
      void this.explore.load();
      void this.loadMine();
    }
    if (!query) {
      this.lastRun = null;
      return;
    }
    const key = encodeQuery(query);
    if (key === this.lastRun) return;
    this.lastRun = key;
    void this.explore.run(query);
  }

  private restore(): void {
    let raw: unknown = null;
    try {
      raw = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? 'null');
    } catch {
      raw = null;
    }
    if (typeof raw !== 'object' || raw === null) return;
    const { pinned, open } = raw as { pinned?: unknown; open?: unknown };
    const tabs = Array.isArray(pinned) ? [...new Set(pinned.filter(isTabId))] : [];
    if (tabs.length === 0) return;
    this.pinned.value = tabs;
    this.open.value = isTabId(open) && tabs.includes(open) ? open : tabs[0];
  }

  private save(): void {
    try {
      this.storage?.setItem(
        STORAGE_KEY,
        JSON.stringify({ pinned: this.pinned.peek(), open: this.open.peek() }),
      );
    } catch {
      // Not remembered; the tabs still work on this page.
    }
  }
}
