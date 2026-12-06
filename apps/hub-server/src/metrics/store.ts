import type { Pool } from 'pg';
import { BUILTINS } from './builtins.js';
import { MetricError } from './types.js';
import type { MetricDefinition, MetricRow } from './types.js';
import { validateDefinition, validateName } from './validate.js';

const COLUMNS = 'id, name, description, definition, builtin, created_at, updated_at';

interface Row {
  id: string;
  name: string;
  description: string | null;
  definition: MetricDefinition;
  builtin: boolean;
  created_at: Date;
  updated_at: Date;
}

const toRow = (r: Row): MetricRow => ({
  id: Number(r.id),
  name: r.name,
  description: r.description,
  definition: r.definition,
  builtin: r.builtin,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

/** Names and definitions are checked together so one call reports every problem. */
function check(name: unknown, description: unknown, definition: unknown): MetricDefinition {
  const errors = validateName(name, description);
  const v = validateDefinition(definition);
  if (!v.ok) {
    for (const [k, msg] of Object.entries(v.errors)) errors[`definition.${k}`] = msg;
  }
  if (Object.keys(errors).length > 0 || !v.ok) {
    throw new MetricError('invalid', 'the metric is not valid', errors);
  }
  return v.def;
}

const isUniqueViolation = (e: unknown): boolean => (e as { code?: string }).code === '23505';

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

export async function createMetric(
  pool: Pool,
  input: { name: unknown; description?: unknown; definition: unknown },
): Promise<MetricRow> {
  const def = check(input.name, input.description, input.definition);
  try {
    const { rows } = await pool.query<Row>(
      `INSERT INTO metrics (name, description, definition) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [
        (input.name as string).trim(),
        (input.description as string | null | undefined) ?? null,
        def,
      ],
    );
    return toRow(rows[0]);
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new MetricError('conflict', 'a metric with that name exists', { name: 'already used' });
    }
    throw e;
  }
}

export async function updateMetric(
  pool: Pool,
  id: number,
  input: { name: unknown; description?: unknown; definition: unknown },
): Promise<MetricRow> {
  const current = await getMetric(pool, id);
  if (current.builtin)
    throw new MetricError('builtin', 'built-in metrics cannot be edited; clone it');
  const def = check(input.name, input.description, input.definition);
  try {
    const { rows } = await pool.query<Row>(
      `UPDATE metrics SET name = $2, description = $3, definition = $4, updated_at = now()
        WHERE id = $1 AND NOT builtin RETURNING ${COLUMNS}`,
      [
        id,
        (input.name as string).trim(),
        (input.description as string | null | undefined) ?? null,
        def,
      ],
    );
    if (!rows[0]) throw new MetricError('not_found', `no metric ${id}`);
    return toRow(rows[0]);
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new MetricError('conflict', 'a metric with that name exists', { name: 'already used' });
    }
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
      if ((e as { code?: string }).code !== 'conflict') throw e;
    }
  }
  throw new MetricError('conflict', 'too many copies of this metric');
}

/** Idempotent. Keeps built-ins current when a release changes them. */
export async function seedBuiltins(pool: Pool): Promise<void> {
  for (const b of BUILTINS) {
    await pool.query(
      `INSERT INTO metrics (name, description, definition, builtin) VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (name) DO UPDATE SET
         description = EXCLUDED.description, definition = EXCLUDED.definition,
         builtin = TRUE, updated_at = now()
       WHERE metrics.builtin`,
      [b.name, b.description, b.definition],
    );
  }
}
