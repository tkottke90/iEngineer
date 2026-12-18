import { serverRoute } from 'hono-preact';
import type { ExplorerSlice } from '@iracing-engineer/types';
import { explorerChannel } from '../../realtime/channels.js';
import { loadExplorer } from '../../explorer/feed.js';

const route = serverRoute('/explorer');

export const serverLoaders = {
  /**
   * The explorer slice for the query string (session, cars, drivers, point, axis,
   * scope, metric, lines). Re-runs when the query changes and on every publish to
   * the explorer channel; it reads the in-memory cache, never PostgreSQL per push.
   */
  explorer: route.liveLoader<ExplorerSlice>({
    topic: () => explorerChannel.key(),
    load: async (ctx) =>
      loadExplorer(ctx.location.searchParams as Record<string, string | undefined>),
  }),
};
