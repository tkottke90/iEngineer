import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import type { Pool, PoolConfig } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import type { ChangeReason } from '../analysis-pipeline.js';
import { createChangeNotifier } from '../change-notifier.js';
import { OverlayDataFeed } from './data-feed.js';
import { OverlayMetrics } from './metrics/overlay-metrics.js';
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
  /** Directories that may hold `assets/wsu.style.css` for the first-run seed. */
  staticRoots: string[];
}

/** How long a user's live view is reused, so a busy OBS poll costs one membership lookup per second at most. */
const VIEW_TTL_MS = 1_000;

const MAX_LOAD_RETRY_MS = 30_000;

/** What a view of a session that has just closed reads until its feed is dropped. */
const EMPTY_INPUTS: OverlayLiveInputs = {
  telemetry: new TelemetryStore(),
  race: new RaceState().getSnapshot(),
  strategy: null
};

/**
 * Overlays (Docs/Specs/server-overlays-serving.md): every overlay and shared style cached in memory by OverlayStore, on
 * a pool of its own. Serving reads only memory and Redis, so a PostgreSQL outage leaves `/o/*` working; writes go to
 * PostgreSQL first, then the cache. An overlay URL shows its key holder's live session and car
 * (Docs/Specs/concurrent-sessions.md §3): one data feed per view, each advancing at most 5 times a second plus a
 * heartbeat, and metrics evaluated per live session.
 */
export class OverlayService {
  readonly store: OverlayStore;
  readonly renderer = new OverlayRenderer();
  readonly assets: OverlayStaticAssets;
  /** One data feed per view (session and car), created when an overlay first asks for it. */
  private readonly feeds = new Map<string, { view: View; feed: OverlayDataFeed }>();
  /** Each live session's metrics, sharing one small pool. */
  private readonly sessionMetrics = new Map<string, OverlayMetrics>();
  private readonly metricsPool: Pool;
  private readonly views = new Map<number, { view: View | null; at: number }>();
  private readonly connectionString: string;
  /** Editor preview sessions, in memory only (Docs/Specs/server-overlays-editor.md). */
  readonly previews = new PreviewStore();
  /**
   * The metrics offered to overlays, for the editor and sample data; a live session's values are evaluated in the
   * background into memory by its own `OverlayMetrics` (Docs/Specs/server-overlays-metrics.md).
   */
  readonly metrics: OverlayMetrics;
  private readonly pool: Pool;
  private readonly notifier: { notify: (reason: ChangeReason) => void; stop: () => void };
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    connectionString: string,
    private readonly logger: NamespacedLogger,
    private readonly deps: OverlayServiceDeps,
    factory: PoolFactory = (config) => new pg.Pool(config)
  ) {
    this.pool = factory({
      connectionString,
      connectionTimeoutMillis: 3_000,
      statement_timeout: 3_000,
      max: 2
    });
    this.pool.on('error', (err) => this.logger.warn('Overlay pool error', { error: String(err) }));
    this.store = new OverlayStore(this.pool);
    this.assets = loadOverlayAssets();
    this.connectionString = connectionString;
    this.notifier = createChangeNotifier(() => this.bumpAll());
    // Its own pool for every session's metrics: a rebuild queues up to its cap, two at a time, and must never hold the
    // metric routes' connections.
    this.metricsPool = factory({ connectionString, connectionTimeoutMillis: 3_000, statement_timeout: 3_000, max: 2 });
    this.metricsPool.on('error', (err) => this.logger.warn('Overlay metrics pool error', { error: String(err) }));
    // No session: it only keeps the list of exposed metrics.
    this.metrics = new OverlayMetrics(
      connectionString,
      logger,
      {
        sessionKey: () => null,
        occupant: () => null,
        aliases: () => ({ standings: [], playerIdx: null, cameraIdx: null }),
        bump: () => {},
        sharedPool: this.metricsPool
      },
      factory
    );
  }

  /**
   * The live data for a user: their live session and car's feed, or null when they have none (the overlay then shows
   * sample data). A membership lookup failure counts as none.
   */
  async liveFeed(userId: number | null): Promise<OverlayDataFeed | null> {
    if (userId === null) return null;
    const view = await this.viewOf(userId);
    if (!view || !this.deps.liveKeys().includes(view.sessionKey)) return null;
    return this.feedFor(view);
  }

  private async viewOf(userId: number): Promise<View | null> {
    const now = Date.now();
    const cached = this.views.get(userId);
    if (cached && now - cached.at < VIEW_TTL_MS) return cached.view;
    const view = await this.deps.viewOf(userId).catch(() => null);
    this.views.set(userId, { view, at: now });
    return view;
  }

  /** A view's feed: that session's state, with the view's car as `player`. */
  feedFor(view: View): OverlayDataFeed {
    const key = viewKey(view);
    let entry = this.feeds.get(key);
    if (!entry) {
      const { sessionKey, carIdx } = view;
      const feed = new OverlayDataFeed(() => {
        const inputs = this.deps.inputsFor(sessionKey, carIdx) ?? EMPTY_INPUTS;
        return {
          ...inputs,
          heroIdx: carIdx,
          metrics: this.metricsFor(sessionKey).input((car) => this.deps.occupant(sessionKey, car))
        };
      });
      entry = { view, feed };
      this.feeds.set(key, entry);
    }
    return entry.feed;
  }

  /** A live session's metrics, started on first use; aliases come from its player car's view. */
  private metricsFor(sessionKey: string): OverlayMetrics {
    let metrics = this.sessionMetrics.get(sessionKey);
    if (!metrics) {
      metrics = new OverlayMetrics(this.connectionString, this.logger, {
        sessionKey: () => (this.deps.liveKeys().includes(sessionKey) ? sessionKey : null),
        occupant: (car) => this.deps.occupant(sessionKey, car),
        // Reads the same standings the overlay context holds, and redraws the session's overlays when a rebuild lands.
        aliases: () => {
          const ctx = this.feedFor({ sessionKey, carIdx: this.deps.playerCar(sessionKey) }).current().context;
          return {
            standings: ctx.standings,
            playerIdx: ctx.player?.carIdx ?? null,
            cameraIdx: ctx.camera.driver?.carIdx ?? null
          };
        },
        bump: () => this.bumpSession(sessionKey),
        sharedPool: this.metricsPool
      });
      this.sessionMetrics.set(sessionKey, metrics);
      metrics.start();
    }
    return metrics;
  }

  /** Advances every view's feed, and drops those of sessions that closed. */
  private bumpAll(): void {
    const live = new Set(this.deps.liveKeys());
    for (const [key, { view, feed }] of this.feeds) {
      if (live.has(view.sessionKey)) feed.bump();
      else this.feeds.delete(key);
    }
    for (const [sessionKey, metrics] of this.sessionMetrics) {
      if (live.has(sessionKey)) continue;
      this.sessionMetrics.delete(sessionKey);
      void metrics.stop();
    }
  }

  private bumpSession(sessionKey: string): void {
    for (const { view, feed } of this.feeds.values()) if (view.sessionKey === sessionKey) feed.bump();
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
    this.store.noteUser({ id: user.id, displayName: user.displayName, publicId: user.publicId, groups: user.groups });
  }

  /** A session's change; versions the data feeds, coalesced, and may schedule that session's metrics rebuild. */
  notify(reason: ChangeReason, sessionKey?: string | null): void {
    this.notifier.notify(reason);
    this.metrics.notify(reason);
    if (sessionKey) this.sessionMetrics.get(sessionKey)?.notify(reason);
  }

  /**
   * Starts the metrics refresher, then loads the store into memory, retrying with backoff while PostgreSQL is down, and
   * seeds a first-run overlay.
   */
  async start(attempt = 0): Promise<void> {
    if (this.stopped) return;
    if (attempt === 0) this.metrics.start();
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
    await this.seed().catch((err: unknown) => this.logger.warn('Seeding overlays failed', { error: String(err) }));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = null;
    this.notifier.stop();
    await this.metrics.stop();
    await Promise.all([...this.sessionMetrics.values()].map((m) => m.stop()));
    this.sessionMetrics.clear();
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
