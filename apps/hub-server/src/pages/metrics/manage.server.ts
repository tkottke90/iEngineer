import { defineAction, defineLoader } from 'hono-preact';
import { getPool } from '../../db/client.js';
import { runMetricAction, type MetricActionResult } from '../../metrics/action.js';
import {
  cloneMetric,
  createMetric,
  deleteMetric,
  listMetrics,
  updateMetric,
} from '../../metrics/store.js';
import type { MetricRow } from '../../metrics/types.js';

export interface ManagePageData {
  ready: boolean;
  metrics: MetricRow[];
}

export interface SaveMetricPayload {
  /** Present when editing; absent when creating. */
  id?: number;
  name: string;
  description?: string;
  definition: unknown;
  exposed?: boolean;
  slug?: string;
}

export const serverLoaders = {
  default: defineLoader<ManagePageData>(async () => {
    try {
      return { ready: true, metrics: await listMetrics(getPool()) };
    } catch {
      return { ready: false, metrics: [] };
    }
  }),
};

export const serverActions = {
  saveMetric: defineAction<SaveMetricPayload, MetricActionResult<MetricRow>>(async (_ctx, p) =>
    runMetricAction(() =>
      p?.id
        ? updateMetric(getPool(), p.id, p)
        : createMetric(getPool(), {
            name: p?.name,
            description: p?.description,
            definition: p?.definition,
            exposed: p?.exposed,
            slug: p?.slug,
          }),
    ),
  ),
  deleteMetric: defineAction<{ id: number }, MetricActionResult<true>>(async (_ctx, p) =>
    runMetricAction(async () => {
      await deleteMetric(getPool(), Number(p?.id));
      return true as const;
    }),
  ),
  cloneMetric: defineAction<{ id: number }, MetricActionResult<MetricRow>>(async (_ctx, p) =>
    runMetricAction(() => cloneMetric(getPool(), Number(p?.id))),
  ),
};
