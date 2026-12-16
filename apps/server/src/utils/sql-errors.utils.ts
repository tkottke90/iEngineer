/** A missing table or column: the schema is not migrated yet, so the data itself is fine. */
export const SCHEMA_NOT_READY: ReadonlySet<string> = new Set(['42P01', '42703']);

/** The SQLSTATE of a database error: `sqlState` on Prisma's `SqlQueryError`, `code` on the pg pool's errors. */
export function sqlStateOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { sqlState, code } = error as { sqlState?: unknown; code?: unknown };
  if (typeof sqlState === 'string') return sqlState;
  if (typeof code === 'string') return code;
  return null;
}

export function isSchemaNotReady(error: unknown): boolean {
  const state = sqlStateOf(error);
  return state !== null && SCHEMA_NOT_READY.has(state);
}

/** A unique constraint refused the write (SQLSTATE 23505). */
export function isUniqueViolation(error: unknown): boolean {
  return sqlStateOf(error) === '23505';
}
