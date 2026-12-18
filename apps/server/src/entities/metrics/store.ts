// Ported from apps/hub-server/src/metrics/store.ts (Docs/Specs/server-metrics.md); owned per user since
// Docs/Specs/metric-builder.md §1.
import type { Pool } from 'pg';
import { metricSlugFromName } from '@iracing-engineer/types';
import { BUILTINS } from './builtins.js';
import { MetricError } from '../../types/metrics.js';
import type { MetricDefinition, MetricRow } from '../../types/metrics.js';
import {
  validateDefinition,
  validateName,
  validateSlug,
  validateTargetFree,
} from '../../utils/metrics-validate.utils.js';

const COLUMNS = 'id, name, description, definition, builtin, slug, user_id, created_at, updated_at';

interface Row {
  id: string;
  name: string;
  description: string | null;
  definition: MetricDefinition;
  builtin: boolean;
  slug: string | null;
  user_id: number | null;
  created_at: Date;
  updated_at: Date;
}

/** A row as `caller` sees it; `owned` tells their metrics from the built-ins. */
const toRow = (r: Row, caller: number | null): MetricRow => ({
  id: Number(r.id),
  name: r.name,
  description: r.description,
  definition: r.definition,
  builtin: r.builtin,
  slug: r.slug,
  userId: r.user_id,
  owned: r.user_id !== null && r.user_id === caller,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

export interface MetricInput {
  name: unknown;
  description?: unknown;
  definition: unknown;
  slug?: unknown;
}

interface Checked {
  name: string;
  description: string | null;
  def: MetricDefinition;
  slug: string;
}

/** Names, definition and slug are checked together so one call reports every problem. */
function check(input: MetricInput): Checked {
  const errors = validateName(input.name, input.description);
  const v = validateDefinition(input.definition);
  if (!v.ok) {
    for (const [k, msg] of Object.entries(v.errors)) errors[`definition.${k}`] = msg;
  } else Object.assign(errors, validateTargetFree(v.def));
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const slug = validateSlug(input.slug, name);
  Object.assign(errors, slug.errors);
  if (Object.keys(errors).length > 0 || !v.ok) {
    throw new MetricError('invalid', 'the metric is not valid', errors);
  }
  return {
    name,
    description: (input.description as string | null | undefined) ?? null,
    def: v.def,
    slug: slug.slug,
  };
}

const isUniqueViolation = (e: unknown): boolean => (e as { code?: string }).code === '23505';

/** A unique violation is the name's or the slug's: say which field to fix. */
function conflict(e: unknown): MetricError {
  const constraint = (e as { constraint?: string }).constraint ?? '';
  if (constraint.endsWith('slug_key')) {
    return new MetricError('conflict', 'one of your metrics has that slug', {
      slug: 'already used',
    });
  }
  return new MetricError('conflict', 'one of your metrics has that name', { name: 'already used' });
}

/** The built-ins and `userId`'s metrics (only the built-ins for null), built-ins first. */
export async function listMetrics(pool: Pool, userId: number | null): Promise<MetricRow[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM metrics WHERE user_id IS NULL OR user_id = $1 ORDER BY user_id NULLS FIRST, name`,
    [userId],
  );
  return rows.map((r) => toRow(r, userId));
}

/** A built-in or one of `userId`'s metrics; anyone else's reads as missing. */
export async function getMetric(pool: Pool, id: number, userId: number | null): Promise<MetricRow> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM metrics WHERE id = $1 AND (user_id IS NULL OR user_id = $2)`,
    [id, userId],
  );
  if (!rows[0]) throw new MetricError('not_found', `no metric ${id}`);
  return toRow(rows[0], userId);
}

/** A metric owned by `userId`, unless they already have `maxPerUser`. */
export async function createMetric(
  pool: Pool,
  userId: number,
  input: MetricInput,
  maxPerUser: number,
): Promise<MetricRow> {
  const c = check(input);
  try {
    // The count and the insert are one statement, so two saves at once cannot both pass the limit's last slot unseen.
    const { rows } = await pool.query<Row>(
      `INSERT INTO metrics (name, description, definition, slug, user_id)
       SELECT $1, $2, $3, $4, $5
        WHERE (SELECT count(*) FROM metrics WHERE user_id = $5) < $6
       RETURNING ${COLUMNS}`,
      [c.name, c.description, c.def, c.slug, userId, maxPerUser],
    );
    if (!rows[0])
      throw new MetricError(
        'limit',
        `you have ${maxPerUser} metrics, the most there can be: delete one first`,
      );
    return toRow(rows[0], userId);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(e);
    throw e;
  }
}

export async function updateMetric(
  pool: Pool,
  userId: number,
  id: number,
  input: MetricInput,
): Promise<MetricRow> {
  const current = await getMetric(pool, id, userId);
  if (current.builtin)
    throw new MetricError('builtin', 'built-in metrics cannot be edited; copy it');
  const c = check(input);
  try {
    const { rows } = await pool.query<Row>(
      `UPDATE metrics SET name = $2, description = $3, definition = $4, slug = $5, updated_at = now()
        WHERE id = $1 AND user_id = $6 RETURNING ${COLUMNS}`,
      [id, c.name, c.description, c.def, c.slug, userId],
    );
    if (!rows[0]) throw new MetricError('not_found', `no metric ${id}`);
    return toRow(rows[0], userId);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(e);
    throw e;
  }
}

export async function deleteMetric(pool: Pool, userId: number, id: number): Promise<void> {
  const current = await getMetric(pool, id, userId);
  if (current.builtin) throw new MetricError('builtin', 'built-in metrics cannot be deleted');
  await pool.query('DELETE FROM metrics WHERE id = $1 AND user_id = $2', [id, userId]);
}

/**
 * A copy of a built-in or of one of `userId`'s metrics, owned by them, under a free name and slug ("<name> (copy)"
 * and `<slug>_copy`, then "(copy 2)" and `_copy2`, …).
 */
export async function cloneMetric(
  pool: Pool,
  userId: number,
  id: number,
  maxPerUser: number,
): Promise<MetricRow> {
  const src = await getMetric(pool, id, userId);
  const base = src.slug ?? metricSlugFromName(src.name);
  for (let n = 1; n <= 20; n++) {
    const suffix = n > 1 ? ` ${n}` : '';
    const tail = `_copy${n > 1 ? n : ''}`;
    try {
      return await createMetric(
        pool,
        userId,
        {
          name: `${src.name.slice(0, 80 - 8 - suffix.length)} (copy${suffix})`,
          description: src.description,
          definition: src.definition,
          slug: `${base.slice(0, 40 - tail.length)}${tail}`,
        },
        maxPerUser,
      );
    } catch (e) {
      if ((e as { code?: string }).code !== 'conflict') throw e;
    }
  }
  throw new MetricError('conflict', 'too many copies of this metric');
}

/** Idempotent. Keeps built-ins current when a release changes them; a user's slug can never be a built-in's. */
export async function seedBuiltins(pool: Pool): Promise<void> {
  for (const b of BUILTINS) {
    await pool.query(
      `INSERT INTO metrics (name, description, definition, builtin, slug)
       VALUES ($1, $2, $3, TRUE, $4)
       ON CONFLICT (name) WHERE user_id IS NULL DO UPDATE SET
         description = EXCLUDED.description, definition = EXCLUDED.definition,
         builtin = TRUE, slug = EXCLUDED.slug, updated_at = now()
       WHERE metrics.builtin`,
      [b.name, b.description, b.definition, b.slug],
    );
  }
}
