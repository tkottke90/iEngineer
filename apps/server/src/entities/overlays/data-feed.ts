// Ported from apps/hub-server/src/overlays/data-feed.ts (Docs/Specs/server-overlays-serving.md).
import type { OverlayContext } from '@iracing-engineer/types';
import { buildOverlayContext, type OverlayInputs } from './context-builder.js';
import { sampleContext } from './sample.js';
import type { ExposedMetric } from './metrics/types.js';

export interface FeedResponse {
  /** null when the client is already at the current version (→ 204). */
  body: string | null;
  dataVersion: number;
}

/**
 * Versioned overlay data for the polling runtime (Docs/Specs/overlays.md §7).
 * `bump()` is called by the throttled pipeline notifier (≤ 5 Hz + 1 s
 * heartbeat); the context and its JSON are built at most once per version, no
 * matter how many overlays poll.
 */
export class OverlayDataFeed {
  private version = 1;
  private cache: { version: number; context: OverlayContext; json: string } | null = null;

  constructor(private readonly inputs: () => Omit<OverlayInputs, 'dataVersion' | 'now'>) {}

  bump(): void {
    this.version++;
  }

  get dataVersion(): number {
    return this.version;
  }

  current(now = Date.now()): { context: OverlayContext; json: string } {
    if (this.cache?.version !== this.version) {
      const context = buildOverlayContext({ ...this.inputs(), now, dataVersion: this.version });
      this.cache = {
        version: this.version,
        context,
        json: JSON.stringify({ dataVersion: this.version, data: context }),
      };
    }
    return this.cache;
  }

  /** Long-poll-free cursor read: unchanged since `since` → body null. */
  read(since: number | null, now = Date.now()): FeedResponse {
    if (since !== null && since === this.version) return { body: null, dataVersion: this.version };
    return { body: this.current(now).json, dataVersion: this.version };
  }
}

/** Sample feed: a new version every second so previews animate; `exposed` gets a sample value each. */
export function readSample(
  since: number | null,
  now = Date.now(),
  exposed: readonly ExposedMetric[] = [],
): FeedResponse {
  const tick = Math.floor(now / 1000);
  if (since !== null && since === tick) return { body: null, dataVersion: tick };
  return {
    body: JSON.stringify({ dataVersion: tick, data: sampleContext(tick, now, exposed) }),
    dataVersion: tick,
  };
}
