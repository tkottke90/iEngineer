import {
  definitionToQuery,
  type ExploreGroupValue,
  type ExploreQuery,
  type ExploreResult,
  type ExploreSeries,
} from '@iracing-engineer/types';
import { batch, computed, signal } from '@preact/signals';
import type { SessionSummary } from '@/routes/data-explorer/explore-query.utils';
import { ApiError } from '@/services/api';
import { exploreApi, type ExploreApi } from '@/services/explore.service';
import {
  metricsApi,
  type EvalTarget,
  type MetricsApi,
  type MetricSummary,
  type SessionTargets,
} from '@/services/metrics.service';
import { ExploreModel, exploreError } from './explore-query.model';

// A metric across the field (Docs/Specs/metric-field-values.md §2-3): the metric's query grouped by car or driver for
// one session, within a class, on the explore engine, so it is one query for the whole field and live like the explorer.

export type FieldBy = 'car' | 'driver';
export type FieldView = 'lines' | 'table';

/** One row of the ranked table: a group's value, or a line's latest point (with its x). */
export interface FieldRow {
  groups: ExploreGroupValue[];
  value: number | null;
  samples: number | null;
  x: number | null;
  followed: boolean;
}

export interface FieldPick {
  session?: string;
  target?: EvalTarget;
  by?: FieldBy;
  carClass?: number | null;
  view?: FieldView;
}

export class MetricField {
  readonly metric = signal<MetricSummary | null>(null);
  readonly notFound = signal(false);
  readonly sessionError = signal(false);
  readonly error = signal<string | null>(null);
  readonly sessions = signal<SessionSummary[] | null>(null);
  readonly liveKey = signal<string | null>(null);
  readonly session = signal<string | null>(null);
  readonly target = signal<EvalTarget>('mine');
  readonly targets = signal<SessionTargets | null>(null);
  readonly by = signal<FieldBy>('car');
  /** The class compared; null is every class. */
  readonly carClass = signal<number | null>(null);
  readonly view = signal<FieldView>('lines');
  readonly ascending = signal(true);
  readonly explore: ExploreModel;
  /** The followed car's (or driver's) line, when the field's lines left it out. */
  readonly followedLine = signal<ExploreSeries | null>(null);

  readonly series = computed(() => this.metric.value?.definition.shape === 'series');

  /** The session's classes, in the order the cars list them. */
  readonly classes = computed(() => {
    const seen = new Map<number, string>();
    for (const c of this.targets.value?.cars ?? []) {
      if (c.carClassId !== null && !seen.has(c.carClassId))
        seen.set(c.carClassId, c.carClassName ?? `Class ${c.carClassId}`);
    }
    return [...seen].map(([id, name]) => ({ id, name }));
  });

  /** The car the page is about: the picked car, the picked driver's car, else the caller's. */
  readonly followedCar = computed<number | null>(() => {
    const target = this.target.value;
    const targets = this.targets.value;
    if (target !== 'mine' && 'car' in target) return target.car;
    if (target !== 'mine')
      return targets?.drivers.find((d) => d.driverId === target.driver)?.carIdxs[0] ?? null;
    return targets?.yourCar ?? null;
  });

  /** The metric's query for the field: grouped by car or driver, in one session, within the class. */
  readonly query = computed<ExploreQuery | null>(() => {
    const metric = this.metric.value;
    const session = this.session.value;
    if (!metric || !session) return null;
    const q = definitionToQuery(metric.definition);
    const filter = { ...q.filter };
    const carClass = this.carClass.value;
    if (carClass !== null) filter.carClass = carClass;
    return { ...q, sessions: [session], groupBy: [this.by.value], filter };
  });

  /** The lines drawn: the field's, plus the followed one when they left it out. */
  readonly lines = computed<ExploreSeries[]>(() => {
    const result = this.explore.result.value;
    const lines = result?.shape === 'series' ? [...result.series] : [];
    const extra = this.followedLine.value;
    if (extra && !lines.some((l) => this.isFollowed(l.groups))) lines.push(extra);
    return lines;
  });

  /** The ranked table: each group's value, or each line's latest point; no data last, whatever the order. */
  readonly tableRows = computed<FieldRow[]>(() => {
    const result = this.explore.result.value;
    let rows: FieldRow[] = [];
    if (result?.shape === 'rows') {
      rows = result.rows.map((r) => ({
        groups: r.groups,
        value: r.value,
        samples: r.samples,
        x: null,
        followed: this.isFollowed(r.groups),
      }));
    } else if (result?.shape === 'series') {
      rows = this.lines.value.map((l) => {
        const last = [...l.points].reverse().find((p) => p.y !== null) ?? null;
        return {
          groups: l.groups,
          value: last?.y ?? null,
          samples: null,
          x: last?.x ?? null,
          followed: this.isFollowed(l.groups),
        };
      });
    }
    const up = this.ascending.value ? 1 : -1;
    return rows.sort((a, b) => {
      if (a.value === null || b.value === null)
        return a.value === null ? (b.value === null ? 0 : 1) : -1;
      return (a.value - b.value) * up;
    });
  });

  private explorePeek: ExploreApi;
  private followedRun = 0;
  /** The result the followed line was last looked up for: the run and the page's refresh effect both ask. */
  private followedFor: ExploreResult | null = null;

  constructor(
    api: ExploreApi = exploreApi,
    private readonly metrics: Pick<MetricsApi, 'get' | 'sessions' | 'targets'> = metricsApi,
  ) {
    this.explore = new ExploreModel(api);
    this.explorePeek = api;
  }

  /** Whether a row or line is the followed car or driver. */
  isFollowed(groups: readonly ExploreGroupValue[]): boolean {
    const g = groups.find((x) => x.dimension === this.by.peek());
    if (!g || g.id === null) return false;
    const target = this.target.peek();
    if (this.by.peek() === 'driver') {
      if (target !== 'mine' && 'driver' in target) return g.id === target.driver;
      const car = this.followedCar.peek();
      return (
        car !== null &&
        (this.targets
          .peek()
          ?.drivers.find((d) => d.driverId === g.id)
          ?.carIdxs.includes(car) ??
          false)
      );
    }
    return g.id === String(this.followedCar.peek());
  }

  /** The metric, the sessions (the picked one if the caller has it), its cars and drivers, then the field. */
  async load(id: number, pick: FieldPick = {}): Promise<void> {
    try {
      const [metric, { sessions, live }] = await Promise.all([
        this.metrics.get(id),
        this.metrics.sessions(),
      ]);
      const fallback =
        sessions.find((x) => x.sessionKey === live)?.sessionKey ?? sessions[0]?.sessionKey ?? null;
      const known =
        pick.session !== undefined && sessions.some((x) => x.sessionKey === pick.session);
      batch(() => {
        this.metric.value = metric;
        this.sessions.value = sessions;
        this.liveKey.value = live;
        this.session.value = known ? pick.session! : fallback;
        this.sessionError.value = pick.session !== undefined && !known;
        this.target.value = known ? (pick.target ?? 'mine') : 'mine';
        this.by.value = pick.by ?? 'car';
        this.view.value = pick.view ?? 'lines';
      });
      await this.loadTargets(pick.carClass);
      void this.explore.load();
      await this.run();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) this.notFound.value = true;
      else this.error.value = exploreError(error);
    }
  }

  /** Another session (who resets to the caller's car, the class to theirs) or another car or driver. */
  async choose(session: string, target: EvalTarget): Promise<void> {
    const newSession = session !== this.session.peek();
    batch(() => {
      this.session.value = session;
      this.target.value = newSession ? 'mine' : target;
      this.sessionError.value = false;
    });
    if (newSession) await this.loadTargets();
    else this.carClass.value = this.defaultClass();
    await this.run();
  }

  async setBy(by: FieldBy): Promise<void> {
    this.by.value = by;
    await this.run();
  }

  async setClass(carClass: number | null): Promise<void> {
    this.carClass.value = carClass;
    await this.run();
  }

  /** Runs the field's query, then (for a series) the followed line when the field left it out. */
  async run(): Promise<void> {
    const query = this.query.peek();
    if (!query) return;
    this.followedLine.value = null;
    await this.explore.run(query);
    await this.addFollowed(this.explore.result.peek());
  }

  /**
   * For a series, the followed car's (or driver's) line when the result left it out: the same query for that car alone.
   * Called again after each live refresh, so the extra line keeps up.
   */
  async addFollowed(result: ExploreResult | null): Promise<void> {
    if (result !== null && result === this.followedFor) return;
    this.followedFor = result;
    const query = this.query.peek();
    if (
      !query ||
      result?.shape !== 'series' ||
      result.series.some((l) => this.isFollowed(l.groups))
    ) {
      this.followedLine.value = null;
      return;
    }
    const target = this.target.peek();
    const car = this.followedCar.peek();
    const filter =
      this.by.peek() === 'driver' && target !== 'mine' && 'driver' in target
        ? { ...query.filter, driverId: target.driver }
        : car !== null
          ? { ...query.filter, cars: [car] }
          : null;
    if (!filter) return;
    const run = ++this.followedRun;
    try {
      const extra = await this.explorePeek.run({ ...query, filter });
      if (run !== this.followedRun) return;
      this.followedLine.value = extra.shape === 'series' ? (extra.series[0] ?? null) : null;
    } catch {
      // The field is shown without it.
    }
  }

  private async loadTargets(carClass?: number | null): Promise<void> {
    const session = this.session.peek();
    this.targets.value = null;
    if (session) {
      try {
        this.targets.value = await this.metrics.targets(session);
      } catch (error) {
        // A session the caller cannot see: open their newest instead.
        if (error instanceof ApiError && error.status === 404) {
          const newest =
            this.sessions.peek()?.find((s) => s.sessionKey !== session)?.sessionKey ?? null;
          batch(() => {
            this.sessionError.value = true;
            this.session.value = newest;
            this.target.value = 'mine';
          });
          if (newest) return this.loadTargets(carClass);
        }
      }
    }
    this.carClass.value = carClass !== undefined ? carClass : this.defaultClass();
  }

  /** The followed car's class when the field has more than one, else every class. */
  private defaultClass(): number | null {
    if (this.classes.peek().length < 2) return null;
    const car = this.followedCar.peek();
    return this.targets.peek()?.cars.find((c) => c.carIdx === car)?.carClassId ?? null;
  }
}
