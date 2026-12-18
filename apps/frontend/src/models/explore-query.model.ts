import type { ExploreCatalogue, ExploreQuery, ExploreResult } from '@iracing-engineer/types';
import { batch, computed, signal } from '@preact/signals';
import { ApiError } from '@/services/api';
import type { ExploreApi } from '@/services/explore.service';
import {
  DEFAULT_QUERY,
  shapeOf,
  viewOf,
  type ExploreView,
  type SessionSummary,
} from '@/routes/data-explorer/explore-query.utils';

export type ExploreStatus = 'idle' | 'running' | 'ready' | 'error';

/** What a failed run means to the user: the server's own words when it gave some. */
export function exploreError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.serverMessage) return error.serverMessage;
    if (error.status === 504) return 'The query took too long';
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

  /** The view the result shows: the chosen one when its shape allows it. */
  readonly view = computed<ExploreView>(() =>
    viewOf(this.result.value?.shape ?? shapeOf(this.query.value), this.chosenView.value),
  );

  private runs = 0;

  constructor(private readonly api: ExploreApi) {}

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
