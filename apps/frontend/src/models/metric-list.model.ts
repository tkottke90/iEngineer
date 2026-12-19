import {
  definitionToQuery,
  kindsOf,
  type ExploreKind,
  type ExploreVersions,
} from '@iracing-engineer/types';
import { batch, computed, signal } from '@preact/signals';
import { exploreError } from '@/models/explore-query.model';
import type { Outcome } from '@/models/overlay-list.model';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';
import type { ExploreSignal } from '@/services/explore-live.service';
import {
  metricsApi,
  type EvalTarget,
  type MetricsApi,
  type MetricSummary,
  type MetricValue,
  type SessionTargets,
} from '@/services/metrics.service';

/** Values are read this many at a time, so a long list does not queue every request at once. */
const CONCURRENCY = 4;

export type ValueState = MetricValue | 'loading' | 'error';

/** Kinds of rows that move every few seconds: their metrics are read again at most every `sampleRefetchMs`. */
const SAMPLE_KINDS = new Set<ExploreKind>(['car_samples', 'telemetry_samples']);
const SAMPLE_REFETCH_MS = 10_000;

/**
 * The Metrics page (Docs/Specs/metric-builder.md §4, Docs/Specs/metric-field-values.md §1): the built-ins and the
 * caller's metrics, each with its value in a picked session for the caller's car, another car or a driver; live while
 * that session is.
 */
export class MetricList {
  readonly metrics = signal<MetricSummary[] | null>(null);
  readonly error = signal<string | null>(null);
  /** The caller's sessions, newest first; null until loaded. */
  readonly sessions = signal<SessionSummary[] | null>(null);
  readonly liveKey = signal<string | null>(null);
  /** The session the values are for, and who they are for. */
  readonly session = signal<string | null>(null);
  readonly target = signal<EvalTarget>('mine');
  /** The session's cars and drivers; null until loaded (or when they could not be). */
  readonly targets = signal<SessionTargets | null>(null);
  readonly values = signal<ReadonlyMap<number, ValueState>>(new Map());
  readonly mine = computed(() => (this.metrics.value ?? []).filter((m) => m.owned));
  readonly builtins = computed(() => (this.metrics.value ?? []).filter((m) => m.builtin));
  readonly live = computed(
    () => this.session.value !== null && this.session.value === this.liveKey.value,
  );

  private lastVersions = new Map<string, ExploreVersions>();
  private sampleReadAt = -Infinity;
  private reads = 0;

  constructor(private readonly api: MetricsApi = metricsApi) {}

  /** The metrics, the sessions and the values: the URL's session and target when given, else the live (or newest). */
  async load(pick: { session?: string; target?: EvalTarget } = {}): Promise<void> {
    try {
      const [metrics, { sessions, live }] = await Promise.all([
        this.api.list(),
        this.api.sessions(),
      ]);
      const fallback =
        sessions.find((x) => x.sessionKey === live)?.sessionKey ?? sessions[0]?.sessionKey ?? null;
      const session =
        pick.session && sessions.some((x) => x.sessionKey === pick.session)
          ? pick.session
          : fallback;
      batch(() => {
        this.metrics.value = metrics;
        this.sessions.value = sessions;
        this.liveKey.value = live;
        this.session.value = session;
        this.target.value = session === pick.session ? (pick.target ?? 'mine') : 'mine';
        this.error.value = null;
      });
      await this.loadTargets();
      await this.readValues(metrics);
    } catch (error) {
      this.error.value = exploreError(error);
    }
  }

  /** Another session (who resets to the caller's car) or another car or driver: read every value again. */
  async choose(session: string, target: EvalTarget): Promise<void> {
    const newSession = session !== this.session.peek();
    batch(() => {
      this.session.value = session;
      this.target.value = newSession ? 'mine' : target;
    });
    if (newSession) await this.loadTargets();
    await this.readValues(this.metrics.peek() ?? []);
  }

  /**
   * A live session's signal (Docs/Specs/metric-field-values.md §1): read again only the metrics whose rows moved on,
   * those over samples at most every 10 s, quietly. Joining the room reads them all, as signals may have been missed.
   */
  onSignal(signal: ExploreSignal, now = Date.now()): void {
    const session = this.session.peek();
    if (signal.sessionKey !== session) return;
    const metrics = this.metrics.peek() ?? [];
    if (signal.kind === 'joined') {
      void this.readValues(metrics, true);
      return;
    }
    const before = this.lastVersions.get(signal.sessionKey);
    this.lastVersions.set(signal.sessionKey, signal.versions);
    const moved = new Set(
      (Object.keys(signal.versions) as ExploreKind[]).filter(
        (k) => !before || (signal.versions[k] ?? 0) > (before[k] ?? 0),
      ),
    );
    if (moved.size === 0) return;
    let due = metrics.filter((m) =>
      kindsOf(definitionToQuery(m.definition)).some((k) => moved.has(k)),
    );
    const samplesOnly = (m: MetricSummary) =>
      kindsOf(definitionToQuery(m.definition)).every((k) => SAMPLE_KINDS.has(k) || !moved.has(k));
    if (now - this.sampleReadAt < SAMPLE_REFETCH_MS) due = due.filter((m) => !samplesOnly(m));
    else if (due.some(samplesOnly)) this.sampleReadAt = now;
    if (due.length > 0) void this.readValues(due, true);
  }

  private async loadTargets(): Promise<void> {
    const session = this.session.peek();
    this.targets.value = null;
    if (!session) return;
    try {
      this.targets.value = await this.api.targets(session);
    } catch {
      // Unknown: For offers the caller's car only.
    }
  }

  /**
   * Each metric's value now, a few at a time; one that fails reads as an error, the rest carry on. Quiet keeps the
   * values shown until the new ones land. A read for a session or target no longer picked is dropped.
   */
  private async readValues(metrics: readonly MetricSummary[], quiet = false): Promise<void> {
    const session = this.session.peek();
    const target = this.target.peek();
    if (!session) return;
    const read = ++this.reads;
    if (!quiet) {
      const values = new Map(this.values.peek());
      for (const m of metrics) values.set(m.id, 'loading');
      this.values.value = values;
    }
    let next = 0;
    const set = (id: number, v: ValueState) => {
      if (!quiet && read !== this.reads) return;
      if (this.session.peek() !== session || this.target.peek() !== target) return;
      const values = new Map(this.values.peek());
      values.set(id, v);
      this.values.value = values;
    };
    const worker = async () => {
      while (next < metrics.length) {
        const m = metrics[next++];
        try {
          set(m.id, await this.api.evaluateFor(m.id, session, target));
        } catch {
          set(m.id, 'error');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, metrics.length) }, worker));
  }

  /** A new name, slug and description; the definition stays. */
  async rename(
    metric: MetricSummary,
    values: { name: string; slug: string; description: string | null },
  ): Promise<Outcome<MetricSummary>> {
    try {
      const saved = await this.api.update(metric.id, { ...values, definition: metric.definition });
      this.metrics.value = (this.metrics.peek() ?? []).map((m) => (m.id === saved.id ? saved : m));
      return { ok: true, value: saved };
    } catch (error) {
      return { ok: false, message: exploreError(error, 'That metric no longer exists') };
    }
  }

  async remove(metric: MetricSummary): Promise<Outcome<void>> {
    try {
      await this.api.remove(metric.id);
      this.metrics.value = (this.metrics.peek() ?? []).filter((m) => m.id !== metric.id);
      return { ok: true, value: undefined };
    } catch (error) {
      return { ok: false, message: exploreError(error, 'That metric no longer exists') };
    }
  }

  /** A copy of a built-in (or of one of the caller's) as the caller's own. */
  async copy(metric: MetricSummary): Promise<Outcome<MetricSummary>> {
    try {
      return { ok: true, value: await this.api.clone(metric.id) };
    } catch (error) {
      return { ok: false, message: exploreError(error) };
    }
  }
}
