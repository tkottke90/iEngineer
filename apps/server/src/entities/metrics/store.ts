// Ported from apps/hub-server/src/metrics/store.ts (Docs/Specs/server-metrics.md).
import type { Pool } from 'pg';
import { BUILTINS } from './builtins.js';
import { MetricError } from '../../types/metrics.js';
import type { MetricDefinition, MetricRow } from '../../types/metrics.js';
import { validateDefinition, validateExposure, validateName } from '../../utils/metrics-validate.utils.js';

const COLUMNS = 'id, name, description, definition, builtin, exposed, slug, created_at, updated_at';

interface Row {
  id: string;
  name: string;
  description: string | null;
  definition: MetricDefinition;
  builtin: boolean;
  exposed: boolean;
  slug: string | null;
  created_at: Date;
  updated_at: Date;
}

const toRow = (r: Row): MetricRow => ({
  id: Number(r.id),
  name: r.name,
  description: r.description,
  definition: r.definition,
  builtin: r.builtin,
  exposed: r.exposed,
  slug: r.slug,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

export interface MetricInput {
  name: unknown;
  description?: unknown;
  definition: unknown;
  exposed?: unknown;
  slug?: unknown;
}

interface Checked {
  def: MetricDefinition;
  exposed: boolean;
  slug: string | null;
}

/** Names, definition and exposure are checked together so one call reports every problem. */
function check(input: MetricInput): Checked {
  const errors = validateName(input.name, input.description);
  const v = validateDefinition(input.definition);
  if (!v.ok) {
    for (const [k, msg] of Object.entries(v.errors)) errors[`definition.${k}`] = msg;
  }
  let exposure: ReturnType<typeof validateExposure> = { exposed: false, slug: null, errors: {} };
  if (v.ok) {
    exposure = validateExposure(
      input.exposed,
      input.slug,
      v.def,
      typeof input.name === 'string' ? input.name : '',
    );
    Object.assign(errors, exposure.errors);
  }
  if (Object.keys(errors).length > 0 || !v.ok) {
    throw new MetricError('invalid', 'the metric is not valid', errors);
  }
  return { def: v.def, exposed: exposure.exposed, slug: exposure.slug };
}

const isUniqueViolation = (e: unknown): boolean => (e as { code?: string }).code === '23505';

/** A unique violation is the name's or the slug's: say which field to fix. */
function conflict(e: unknown): MetricError {
  if ((e as { constraint?: string }).constraint === 'metrics_slug_key') {
    return new MetricError('conflict', 'a metric with that slug exists', { slug: 'already used' });
  }
  return new MetricError('conflict', 'a metric with that name exists', { name: 'already used' });
}

export async function listMetrics(pool: Pool): Promise<MetricRow[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${COLUMNS} FROM metrics ORDER BY builtin DESC, name`,
  );
  return rows.map(toRow);
}

export async function getMetric(pool: Pool, id: number): Promise<MetricRow> {
  const { rows } = await pool.query<Row>(`SELECT ${COLUMNS} FROM metrics WHERE id = $1`, [id]);
  if (!rows[0]) throw new MetricError('not_found', `no metric ${id}`);
  return toRow(rows[0]);
}

export async function createMetric(pool: Pool, input: MetricInput): Promise<MetricRow> {
  const { def, exposed, slug } = check(input);
  try {
    const { rows } = await pool.query<Row>(
      `INSERT INTO metrics (name, description, definition, exposed, slug)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [
        (input.name as string).trim(),
        (input.description as string | null | undefined) ?? null,
        def,
        exposed,
        slug,
      ],
    );
    return toRow(rows[0]);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(e);
    throw e;
  }
}

export async function updateMetric(pool: Pool, id: number, input: MetricInput): Promise<MetricRow> {
  const current = await getMetric(pool, id);
  if (current.builtin)
    throw new MetricError('builtin', 'built-in metrics cannot be edited; clone it');
  const { def, exposed, slug } = check(input);
  try {
    const { rows } = await pool.query<Row>(
      `UPDATE metrics SET name = $2, description = $3, definition = $4, exposed = $5, slug = $6,
              updated_at = now()
        WHERE id = $1 AND NOT builtin RETURNING ${COLUMNS}`,
      [
        id,
        (input.name as string).trim(),
        (input.description as string | null | undefined) ?? null,
        def,
        exposed,
        slug,
      ],
    );
    if (!rows[0]) throw new MetricError('not_found', `no metric ${id}`);
    return toRow(rows[0]);
  } catch (e) {
    if (isUniqueViolation(e)) throw conflict(e);
    throw e;
  }
}

export async function deleteMetric(pool: Pool, id: number): Promise<void> {
  const current = await getMetric(pool, id);
  if (current.builtin) throw new MetricError('builtin', 'built-in metrics cannot be deleted');
  await pool.query('DELETE FROM metrics WHERE id = $1 AND NOT builtin', [id]);
}

/** A copy under a free name ("<name> copy", "<name> copy 2", …), always editable. */
export async function cloneMetric(pool: Pool, id: number): Promise<MetricRow> {
  const src = await getMetric(pool, id);
  for (let n = 1; n <= 20; n++) {
    const name = `${src.name} copy${n > 1 ? ` ${n}` : ''}`.slice(0, 80);
    try {
      return await createMetric(pool, {
        name,
        description: src.description,
        definition: src.definition,
      });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'conflict') throw e;
    }
  }
  throw new MetricError('conflict', 'too many copies of this metric');
}

/**
 * Idempotent. Keeps built-ins current when a release changes them. A built-in
 * owns its slug: a user metric that took it first loses it (and its exposure).
 */
export async function seedBuiltins(pool: Pool): Promise<void> {
  for (const b of BUILTINS) {
    await pool.query(
      'UPDATE metrics SET slug = NULL, exposed = FALSE WHERE slug = $1 AND (NOT builtin OR name <> $2)',
      [b.slug, b.name],
    );
    await pool.query(
      `INSERT INTO metrics (name, description, definition, builtin, exposed, slug)
       VALUES ($1, $2, $3, TRUE, TRUE, $4)
       ON CONFLICT (name) DO UPDATE SET
         description = EXCLUDED.description, definition = EXCLUDED.definition,
         builtin = TRUE, exposed = TRUE, slug = EXCLUDED.slug, updated_at = now()
       WHERE metrics.builtin`,
      [b.name, b.description, b.definition, b.slug],
    );
  }
}
