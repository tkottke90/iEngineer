import { batch, computed, signal } from '@preact/signals';
import { exploreError } from '@/models/explore-query.model';
import type { Outcome } from '@/models/overlay-list.model';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';
import { metricsApi, type MetricsApi, type MetricSummary, type MetricValue } from '@/services/metrics.service';

/** Values are read this many at a time, so a long list does not queue every request at once. */
const CONCURRENCY = 4;

export type ValueState = MetricValue | 'loading' | 'error';

/**
 * The Metrics page (Docs/Specs/metric-builder.md §4): the built-ins and the caller's metrics, each with its value for
 * the caller's car in their live session, else their newest.
 */
export class MetricList {
  readonly metrics = signal<MetricSummary[] | null>(null);
  readonly error = signal<string | null>(null);
  readonly session = signal<SessionSummary | null>(null);
  readonly values = signal<ReadonlyMap<number, ValueState>>(new Map());
  readonly mine = computed(() => (this.metrics.value ?? []).filter((m) => m.owned));
  readonly builtins = computed(() => (this.metrics.value ?? []).filter((m) => m.builtin));

  constructor(private readonly api: MetricsApi = metricsApi) {}

  async load(): Promise<void> {
    try {
      const [metrics, session] = await Promise.all([this.api.list(), this.api.defaultSession()]);
      batch(() => {
        this.metrics.value = metrics;
        this.session.value = session;
        this.error.value = null;
      });
      await this.readValues(metrics);
    } catch (error) {
      this.error.value = exploreError(error);
    }
  }

  /** Each metric's value now, a few at a time; one that fails reads as an error, the rest carry on. */
  private async readValues(metrics: readonly MetricSummary[]): Promise<void> {
    const session = this.session.value;
    if (!session) return;
    this.values.value = new Map(metrics.map((m) => [m.id, 'loading' as const]));
    let next = 0;
    const set = (id: number, v: ValueState) => {
      const values = new Map(this.values.peek());
      values.set(id, v);
      this.values.value = values;
    };
    const worker = async () => {
      while (next < metrics.length) {
        const m = metrics[next++];
        try {
          set(m.id, await this.api.evaluateMine(m.id, session.sessionKey));
        } catch {
          set(m.id, 'error');
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, metrics.length) }, worker));
  }

  /** A new name, slug and description; the definition stays. */
  async rename(metric: MetricSummary, values: { name: string; slug: string; description: string | null }): Promise<Outcome<MetricSummary>> {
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
