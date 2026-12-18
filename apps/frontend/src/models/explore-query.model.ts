import { queryToDefinition, type ExploreCatalogue, type ExploreQuery, type ExploreResult } from '@iracing-engineer/types';
import { batch, computed, signal } from '@preact/signals';
import { ApiError } from '@/services/api';
import type { ExploreApi } from '@/services/explore.service';
import { metricsApi, type MetricsApi, type MetricSummary } from '@/services/metrics.service';
import type { Outcome } from '@/models/overlay-list.model';
import {
  DEFAULT_QUERY,
  saveRefusal,
  shapeOf,
  viewOf,
  type ExploreView,
  type SessionSummary,
} from '@/routes/data-explorer/explore-query.utils';

export type ExploreStatus = 'idle' | 'running' | 'ready' | 'error';

/** What a failed run means to the user: the server's own words when it gave some. */
export function exploreError(error: unknown, notFound = "Couldn't reach the server"): string {
  if (error instanceof ApiError) {
    if (error.serverMessage) return error.serverMessage;
    if (error.status === 504) return 'The query took too long';
    if (error.status === 404) return notFound;
  }
  return "Couldn't reach the server";
}

/**
 * The Data Explorer page's state (Docs/Specs/data-explorer-view.md §3): the query being edited, the last result and
 * the query it answered, and what the page offers (the catalogue and the caller's sessions).
 */
export class ExploreModel {
  /** The query the chips edit; it runs only on Run. */
  readonly query = signal<ExploreQuery>(DEFAULT_QUERY);
  readonly chosenView = signal<ExploreView | null>(null);
  readonly status = signal<ExploreStatus>('idle');
  readonly result = signal<ExploreResult | null>(null);
  /** The query the result answers. */
  readonly ran = signal<ExploreQuery | null>(null);
  readonly error = signal<string | null>(null);
  readonly catalogue = signal<ExploreCatalogue | null>(null);
  /** The caller's sessions, newest first; null until loaded. */
  readonly sessions = signal<SessionSummary[] | null>(null);
  readonly loadError = signal<string | null>(null);

  /** The saved metric being edited (`?metric=`), or null. */
  readonly editing = signal<MetricSummary | null>(null);
  /** The caller's own metrics, for the slugs a new one may not take; null until loaded. */
  readonly mine = signal<MetricSummary[] | null>(null);

  /** The view the result shows: the chosen one when its shape allows it. */
  readonly view = computed<ExploreView>(() =>
    viewOf(this.result.value?.shape ?? shapeOf(this.query.value), this.chosenView.value),
  );

  private runs = 0;

  constructor(
    private readonly api: ExploreApi,
    private readonly metrics: MetricsApi = metricsApi,
  ) {}

  /** The caller's own metrics. A failure leaves the list unknown; the server still refuses a taken slug. */
  async loadMine(): Promise<void> {
    try {
      this.mine.value = (await this.metrics.list()).filter((m) => m.owned);
    } catch {
      this.mine.value = null;
    }
  }

  /** Opens a saved metric for editing. */
  async loadMetric(id: number): Promise<Outcome<MetricSummary>> {
    try {
      const metric = await this.metrics.get(id);
      this.editing.value = metric;
      return { ok: true, value: metric };
    } catch (error) {
      return { ok: false, message: exploreError(error, 'That metric no longer exists') };
    }
  }

  /** Saves the draft query as a new metric, which is then the one being edited. */
  async saveAs(values: { name: string; slug: string; description: string | null }): Promise<Outcome<MetricSummary>> {
    const t = queryToDefinition(this.query.value);
    if (!t.ok) return { ok: false, message: saveRefusal(this.query.value) ?? '' };
    try {
      const metric = await this.metrics.create({ ...values, definition: t.definition });
      this.editing.value = metric;
      void this.loadMine();
      return { ok: true, value: metric };
    } catch (error) {
      return { ok: false, message: exploreError(error) };
    }
  }

  /** Replaces the edited metric's definition with the draft query; its name and slug stay. */
  async updateEditing(): Promise<Outcome<MetricSummary>> {
    const editing = this.editing.value;
    const t = queryToDefinition(this.query.value);
    if (!editing || !editing.slug) return { ok: false, message: 'No metric is open' };
    if (!t.ok) return { ok: false, message: saveRefusal(this.query.value) ?? '' };
    try {
      const metric = await this.metrics.update(editing.id, {
        name: editing.name,
        slug: editing.slug,
        description: editing.description,
        definition: t.definition,
      });
      this.editing.value = metric;
      return { ok: true, value: metric };
    } catch (error) {
      return { ok: false, message: exploreError(error) };
    }
  }

  async load(): Promise<void> {
    try {
      const [catalogue, sessions] = await Promise.all([this.api.catalogue(), this.api.sessions()]);
      batch(() => {
        this.catalogue.value = catalogue;
        this.sessions.value = sessions;
      });
    } catch (error) {
      this.loadError.value = exploreError(error);
    }
  }

  /** Runs a query; an answer to a run that a newer one replaced is dropped. */
  async run(query: ExploreQuery): Promise<void> {
    const id = ++this.runs;
    batch(() => {
      this.query.value = query;
      this.status.value = 'running';
      this.error.value = null;
    });
    try {
      const result = await this.api.run(query);
      if (id !== this.runs) return;
      batch(() => {
        this.result.value = result;
        this.ran.value = query;
        this.status.value = 'ready';
      });
    } catch (error) {
      if (id !== this.runs) return;
      batch(() => {
        this.error.value = exploreError(error);
        this.status.value = 'error';
      });
    }
  }
}
