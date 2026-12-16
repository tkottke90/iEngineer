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
import { OverlayRenderer } from './render.js';
import { loadDriverTagSeed, loadOverlayAssets, type OverlayStaticAssets } from './static-assets.js';
import { OverlayStore, type StoreUser } from './store.js';

export type PoolFactory = (config: PoolConfig) => Pool;

export interface OverlayServiceDeps {
  /** The live state the overlay context is built from (telemetry, race state, strategy); metrics come from `metrics`. */
  inputs: () => Omit<OverlayInputs, 'dataVersion' | 'now' | 'metrics'>;
  /** The live session, if any. */
  sessionKey: () => string | null;
  /** The driver in a car now, or null. */
  occupant: (carIdx: number) => string | null;
  /** Directories that may hold `assets/wsu.style.css` for the first-run seed. */
  staticRoots: string[];
}

const MAX_LOAD_RETRY_MS = 30_000;

/**
 * Overlays (Docs/Specs/server-overlays-serving.md): every overlay and shared style cached in memory by OverlayStore, on
 * a pool of its own. Serving reads only memory, so a PostgreSQL outage leaves `/o/*` working; writes go to PostgreSQL
 * first, then the cache. The data feed advances at most 5 times a second, plus a heartbeat.
 */
export class OverlayService {
  readonly store: OverlayStore;
  readonly renderer = new OverlayRenderer();
  readonly assets: OverlayStaticAssets;
  readonly feed: OverlayDataFeed;
  /** Editor preview sessions, in memory only (Docs/Specs/server-overlays-editor.md). */
  readonly previews = new PreviewStore();
  /** Exposed metrics, evaluated in the background into memory (Docs/Specs/server-overlays-metrics.md). */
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
    this.feed = new OverlayDataFeed(() => ({ ...deps.inputs(), metrics: this.metrics.input(deps.occupant) }));
    this.notifier = createChangeNotifier(() => this.feed.bump());
    // Reads the same standings the overlay context holds, and redraws live overlays as soon as a rebuild lands.
    this.metrics = new OverlayMetrics(
      connectionString,
      logger,
      {
        sessionKey: deps.sessionKey,
        occupant: deps.occupant,
        aliases: () => {
          const ctx = this.feed.current().context;
          return {
            standings: ctx.standings,
            playerIdx: ctx.player?.carIdx ?? null,
            cameraIdx: ctx.camera.driver?.carIdx ?? null
          };
        },
        bump: () => this.feed.bump()
      },
      factory
    );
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

  /** A pipeline change; versions the data feed, coalesced, and may schedule a metrics rebuild. */
  notify(reason: ChangeReason): void {
    this.notifier.notify(reason);
    this.metrics.notify(reason);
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
