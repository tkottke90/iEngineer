import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ChangeReason } from '../analysis-pipeline.js';
import { createChangeNotifier } from '../change-notifier.js';
import { OverlayDataFeed } from './data-feed.js';
import { OverlayMetrics, offered } from './metrics/overlay-metrics.js';
import type { ExposedMetric } from './metrics/types.js';
import { listMetrics } from '../metrics/store.js';
import { evaluate, evaluateSeries } from '../metrics/evaluate.js';
import { drivingTimeByDriver } from '../car-queries.js';
import { ChartService, type ChartSource } from './charts/chart-service.js';
import type { CarRestriction } from '../../utils/metrics-query.utils.js';
import { OverlayError } from './files.js';
import { PreviewStore } from './previews.js';
import type { OverlayInputs } from './context-builder.js';
import type { View } from '../../utils/live-view.utils.js';
import { viewKey } from '../../utils/live-view.utils.js';
import { OverlayRenderer } from './render.js';
import { loadDriverTagSeed, loadOverlayAssets, type OverlayStaticAssets } from './static-assets.js';
import { OverlayStore, type StoreUser } from './store.js';
import { RaceState } from '../race-state.js';
import { TelemetryStore } from '../telemetry-store.js';

export type PoolFactory = (config: PoolConfig) => Pool;

export type OverlayLiveInputs = Omit<OverlayInputs, 'dataVersion' | 'now' | 'metrics' | 'heroIdx'>;

export interface OverlayServiceDeps {
  /**
   * A live session's state the overlay context is built from for a view of a car (telemetry, race state, strategy);
   * null once it closed.
   */
  inputsFor: (sessionKey: string, carIdx: number | null) => OverlayLiveInputs | null;
  /** The live sessions. */
  liveKeys: () => string[];
  /** A live session's player car. */
  playerCar: (sessionKey: string) => number | null;
  /** The driver in a car of a live session now, or null. */
  occupant: (sessionKey: string, carIdx: number) => string | null;
  /** A user's live session and car (`SessionMembership.liveViewOf`), or null. */
  viewOf: (userId: number) => Promise<View | null>;
  /** The cars whose car data a user may read in a session (Docs/Specs/session-bindings.md §4). */
  carsOf: (userId: number, sessionKey: string) => Promise<CarRestriction>;
  /** Directories that may hold `assets/wsu.style.css` for the first-run seed. */
  staticRoots: string[];
}

/** How long a user's live view is reused, so a busy OBS poll costs one membership lookup per second at most. */
const VIEW_TTL_MS = 1_000;
/** A feed and its metrics nobody has read for this long stop. */
const IDLE_MS = 10 * 60_000;
/** How long an owner's metric list is reused for sample data; a save drops it at once. */
const LIST_TTL_MS = 10_000;

/**
 * What one overlay reader sees: a view (session and car) of a key holder, with the metrics of an overlay's owner
 * evaluated on it (Docs/Specs/metric-builder.md §5).
 */
interface Watch {
  view: View;
  holderId: number | null;
  ownerId: number | null;
  feed: OverlayDataFeed;
  metrics: OverlayMetrics;
  lastRead: number;
}

const MAX_LOAD_RETRY_MS = 30_000;

/** What a view of a session that has just closed reads until its feed is dropped. */
const EMPTY_INPUTS: OverlayLiveInputs = {
  telemetry: new TelemetryStore(),
  race: new RaceState().getSnapshot(),
  strategy: null,
};

/**
 * Overlays (Docs/Specs/server-overlays-serving.md): every overlay and shared style cached in memory by OverlayStore, on
 * a pool of its own. Serving reads only memory and Redis, so a PostgreSQL outage leaves `/o/*` working; writes go to
 * PostgreSQL first, then the cache. An overlay URL shows its key holder's live session and car
 * (Docs/Specs/concurrent-sessions.md §3): one data feed per view, each advancing at most 5 times a second plus a
 * heartbeat, with the overlay owner's metrics evaluated on it (Docs/Specs/metric-builder.md §5).
 */
export class OverlayService {
  readonly store: OverlayStore;
  readonly renderer = new OverlayRenderer();
  readonly assets: OverlayStaticAssets;
  readonly charts: ChartService;
  /** One feed and its metrics per view, key holder and owner, created when an overlay first asks for it. */
  private readonly watches = new Map<string, Watch>();
  /** Every watch's metrics share this pool. */
  private readonly metricsPool: Pool;
  private readonly lists = new Map<string, { at: number; list: Promise<ExposedMetric[]> }>();
  private readonly views = new Map<number, { view: View | null; at: number }>();
  private readonly connectionString: string;
  /** Editor preview sessions, in memory only (Docs/Specs/server-overlays-editor.md). */
  readonly previews = new PreviewStore();
  private readonly pool: Pool;
  private readonly notifier: { notify: (reason: ChangeReason) => void; stop: () => void };
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly deps: OverlayServiceDeps,
    factory: PoolFactory = (config) => new pg.Pool(config),
  ) {
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    this.pool.on('error', (err) => this.logger.warn('Overlay pool error', { error: String(err) }));
    this.store = new OverlayStore(this.pool);
    this.assets = loadOverlayAssets();
    this.connectionString = connectionString;
    this.notifier = createChangeNotifier(() => this.bumpAll());
    // Its own pool for every session's metrics: a rebuild queues up to its cap, two at a time, and must never hold the
    // metric routes' connections.
    this.metricsPool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2,
    });
    this.metricsPool.on('error', (err) =>
      this.logger.warn('Overlay metrics pool error', { error: String(err) }),
    );
    // Charts are the one `/o/*` read that reaches PostgreSQL per request; they share the metrics' two connections.
    this.charts = new ChartService({
      source: (holderId, ownerId) => this.chartSource(holderId, ownerId),
      metrics: (ownerId) => this.metricsList(ownerId),
      value: (key, def, target, cars) =>
        evaluate(this.metricsPool, key, def, target, cars, { commonPace: true }),
      series: (key, def, target, cars) =>
        evaluateSeries(this.metricsPool, key, def, target, cars, { commonPace: true }),
      driverNames: async (key, carIdx) =>
        new Map(
          (await drivingTimeByDriver(this.metricsPool, key, carIdx))
            .filter((r) => r.driverId)
            .map((r) => [r.driverId as string, r.driverName ?? (r.driverId as string)]),
        ),
      logger,
    });
  }

  /** What a chart reads: the holder's live session and car, as their overlay shows it; null without one. */
  private async chartSource(
    holderId: number | null,
    ownerId: number | null,
  ): Promise<ChartSource | null> {
    const feed = await this.liveFeed(holderId, ownerId);
    const view = holderId === null ? null : await this.viewOf(holderId);
    if (!feed || !view || holderId === null) return null;
    const { sessionKey } = view;
    const context = feed.current().context;
    return {
      sessionKey,
      standings: context.standings,
      playerIdx: context.player?.carIdx ?? null,
      cameraIdx: context.camera.driver?.carIdx ?? null,
      occupant: (carIdx) => this.deps.occupant(sessionKey, carIdx),
      cars: await this.deps.carsOf(holderId, sessionKey).catch(() => [] as number[]),
    };
  }

  /**
   * The live data for an overlay: its key holder's live session and car, with its owner's metrics evaluated on it; null
   * when the holder has none (the overlay then shows sample data). A membership lookup failure counts as none.
   */
  async liveFeed(
    holderId: number | null,
    ownerId: number | null = null,
  ): Promise<OverlayDataFeed | null> {
    if (holderId === null) return null;
    const view = await this.viewOf(holderId);
    if (!view || !this.deps.liveKeys().includes(view.sessionKey)) return null;
    return this.feedFor(view, holderId, ownerId);
  }

  private async viewOf(userId: number): Promise<View | null> {
    const now = Date.now();
    const cached = this.views.get(userId);
    if (cached && now - cached.at < VIEW_TTL_MS) return cached.view;
    const view = await this.deps.viewOf(userId).catch(() => null);
    this.views.set(userId, { view, at: now });
    return view;
  }

  /**
   * A view's feed: that session's state with the view's car as `player`, and the owner's metrics (with the built-ins)
   * evaluated from that car, reading car data the holder may see. Reading it keeps it running.
   */
  feedFor(
    view: View,
    holderId: number | null = null,
    ownerId: number | null = null,
  ): OverlayDataFeed {
    const key = `${viewKey(view)}|${holderId ?? '-'}|${ownerId ?? '-'}`;
    let watch = this.watches.get(key);
    if (!watch) watch = this.watch(key, view, holderId, ownerId);
    watch.lastRead = Date.now();
    return watch.feed;
  }

  private watch(key: string, view: View, holderId: number | null, ownerId: number | null): Watch {
    const { sessionKey, carIdx } = view;
    const occupant = (car: number) => this.deps.occupant(sessionKey, car);
    const watch = { view, holderId, ownerId, lastRead: Date.now() } as Watch;
    watch.metrics = new OverlayMetrics(this.connectionString, this.logger, {
      sessionKey: () => (this.deps.liveKeys().includes(sessionKey) ? sessionKey : null),
      occupant,
      // The standings the overlay context holds, with this view's car as the player, so `player` is the holder's car.
      aliases: () => {
        const ctx = watch.feed.current().context;
        return {
          standings: ctx.standings,
          playerIdx: ctx.player?.carIdx ?? null,
          cameraIdx: ctx.camera.driver?.carIdx ?? null,
        };
      },
      bump: () => watch.feed.bump(),
      ownerId,
      cars: holderId === null ? undefined : () => this.deps.carsOf(holderId, sessionKey),
      sharedPool: this.metricsPool,
    });
    watch.feed = new OverlayDataFeed(() => ({
      ...(this.deps.inputsFor(sessionKey, carIdx) ?? EMPTY_INPUTS),
      heroIdx: carIdx,
      metrics: watch.metrics.input(occupant),
    }));
    this.watches.set(key, watch);
    watch.metrics.start();
    return watch;
  }

  /** Advances every feed, and stops those of sessions that closed or that nobody read for a while. */
  private bumpAll(): void {
    const live = new Set(this.deps.liveKeys());
    const now = Date.now();
    for (const [key, watch] of this.watches) {
      if (live.has(watch.view.sessionKey) && now - watch.lastRead < IDLE_MS) {
        watch.feed.bump();
        continue;
      }
      this.watches.delete(key);
      void watch.metrics.stop();
    }
  }

  /**
   * The metrics an owner's overlays read, the built-ins first, for sample data and previews; null is the built-ins only.
   * Briefly cached; a database problem reads as none.
   */
  metricsList(ownerId: number | null): Promise<ExposedMetric[]> {
    const key = String(ownerId ?? '-');
    const cached = this.lists.get(key);
    if (cached && Date.now() - cached.at < LIST_TTL_MS) return cached.list;
    const list = listMetrics(this.metricsPool, ownerId)
      .then((rows) => offered(rows, this.logger))
      .catch((err: unknown) => {
        this.logger.warn('Reading overlay metrics failed', { error: String(err) });
        this.lists.delete(key);
        return [];
      });
    this.lists.set(key, { at: Date.now(), list });
    return list;
  }

  /** An owner saved, edited or deleted a metric: their overlays read it at once. */
  metricsChanged(ownerId: number): void {
    this.lists.delete(String(ownerId));
    for (const watch of this.watches.values())
      if (watch.ownerId === ownerId) watch.metrics.reload();
  }

  /** The store, once it has loaded; the editor's guard (503 until then). */
  requireStore(): OverlayStore {
    if (!this.store.ready) {
      throw new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)');
    }
    return this.store;
  }

  /**
   * At sign-in: remembers the user's public id and groups snapshot for OBS URL checks, then gives every unowned overlay
   * and style to them. Nothing is claimed while the store has not loaded.
   */
  claimFor(user: StoreUser): Promise<number> {
    this.noteUser(user);
    return this.store.claim(user);
  }

  /** Remembers a signed-in user's groups snapshot, so OBS URLs follow a change without waiting for a reload. */
  noteUser(user: StoreUser): void {
    this.store.noteUser({
      id: user.id,
      displayName: user.displayName,
      publicId: user.publicId,
      groups: user.groups,
    });
  }

  /** A user's shown name changed: overlays and styles they own or view show the new one. */
  renameUser(userId: number, name: string): void {
    this.store.renameUser(userId, name);
  }

  /** A session's change; versions the data feeds, coalesced, and may schedule that session's metrics rebuild. */
  notify(reason: ChangeReason, sessionKey?: string | null): void {
    this.notifier.notify(reason);
    if (!sessionKey) return;
    for (const watch of this.watches.values()) {
      if (watch.view.sessionKey === sessionKey) watch.metrics.notify(reason);
    }
  }

  /**
   * Loads the store into memory, retrying with backoff while PostgreSQL is down, and seeds a first-run overlay.
   */
  async start(attempt = 0): Promise<void> {
    if (this.stopped) return;
    try {
      await this.store.load();
    } catch (err) {
      if (this.stopped) return;
      const retryMs = Math.min(MAX_LOAD_RETRY_MS, 2_000 * 2 ** attempt);
      this.logger.warn('Loading overlays failed; retrying', { error: String(err), retryMs });
      this.loadTimer = setTimeout(() => void this.start(attempt + 1), retryMs);
      this.loadTimer.unref?.();
      return;
    }
    this.logger.info('Overlays loaded', { overlays: this.store.list().length });
    await this.seed().catch((err: unknown) =>
      this.logger.warn('Seeding overlays failed', { error: String(err) }),
    );
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = null;
    this.notifier.stop();
    await Promise.all([...this.watches.values()].map((w) => w.metrics.stop()));
    this.watches.clear();
    await this.metricsPool.end().catch(() => {});
    await this.pool.end().catch(() => {});
  }

  /**
   * First run only: with no overlays, create `driver-tag` from the bundled template, plus `wsu.style.css` when the
   * operator has put it in a static root's `assets/`. The hub's seedOverlays.
   */
  private async seed(): Promise<void> {
    if (this.store.list().length > 0) return;
    const files = [{ path: 'index.njk', content: Buffer.from(loadDriverTagSeed()) }];
    const css = this.deps.staticRoots
      .map((root) => path.join(root, 'assets', 'wsu.style.css'))
      .find((p) => existsSync(p));
    if (css) files.push({ path: 'wsu.style.css', content: readFileSync(css) });
    await this.store.create({ slug: 'driver-tag', name: 'Driver tag', files });
    this.logger.info('Seeded overlay "driver-tag"', { withStylesheet: Boolean(css) });
  }
}
