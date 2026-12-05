import { defineLoader } from 'hono-preact';
import { getRuntime } from '../../server/runtime.js';

export interface OverlayListItem {
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  live: boolean;
  pollMs: number;
  updatedAt: number;
  files: number;
}

export interface OverlayListData {
  ready: boolean;
  overlays: OverlayListItem[];
}

export const serverLoaders = {
  default: defineLoader<OverlayListData>(async () => {
    const store = getRuntime()?.overlays;
    if (!store?.ready) return { ready: false, overlays: [] };
    return {
      ready: true,
      overlays: store.list().map((m) => ({
        slug: m.slug,
        name: m.name,
        width: m.width,
        height: m.height,
        live: m.live,
        pollMs: m.pollMs,
        updatedAt: m.updatedAt,
        files: store.get(m.slug)?.files.size ?? 0,
      })),
    };
  }),
};
