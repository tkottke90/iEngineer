// Ported from apps/hub-server/src/overlays/file-rows.ts (Docs/Specs/server-overlays-serving.md).
import type { Pool, PoolClient } from 'pg';
import { OverlayError, etagOf, isOverlayError } from './files.js';

/** A stored file of an overlay or a style. */
export interface StoredFile {
  path: string;
  content: Buffer;
  contentType: string;
  size: number;
  etag: string;
  updatedAt: number;
}

/** The table holding a bundle's files and the column naming its owner. */
export interface FileTable {
  table: 'overlay_files' | 'overlay_style_files';
  owner: 'overlay_id' | 'style_id';
  /** Where the version a person last saved is kept while an agent's changes stand. */
  backups: 'overlay_file_backups' | 'overlay_style_file_backups';
}

export const OVERLAY_FILES: FileTable = {
  table: 'overlay_files',
  owner: 'overlay_id',
  backups: 'overlay_file_backups',
};
export const STYLE_FILES: FileTable = {
  table: 'overlay_style_files',
  owner: 'style_id',
  backups: 'overlay_style_file_backups',
};

type Row = Record<string, unknown>;

export const toFile = (r: Row): StoredFile => ({
  path: String(r.path),
  content: r.content as Buffer,
  contentType: String(r.content_type),
  size: Number(r.size),
  etag: String(r.etag),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

/** Create or overwrite one file row. */
export async function insertFile(
  c: PoolClient,
  t: FileTable,
  ownerId: number,
  path: string,
  content: Buffer,
  contentType: string,
): Promise<StoredFile> {
  const r = await c.query(
    `INSERT INTO ${t.table} (${t.owner}, path, content, content_type, size, etag)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (${t.owner}, path) DO UPDATE SET content = EXCLUDED.content,
       content_type = EXCLUDED.content_type, size = EXCLUDED.size, etag = EXCLUDED.etag,
       updated_at = now()
     RETURNING *`,
    [ownerId, path, content, contentType, content.length, etagOf(content)],
  );
  return toFile(r.rows[0]);
}

/** Refuse a write that would take a bundle over `maxBytes`. */
export function checkTotals(
  existingSizes: number[],
  extra: number,
  maxBytes: number,
  what: string,
): void {
  const total = existingSizes.reduce((a, b) => a + b, 0) + extra;
  if (total > maxBytes) {
    throw new OverlayError('limit', `${what} can hold at most ${maxBytes / 1024 / 1024} MB`);
  }
}

export async function query(pool: Pool, text: string, values: unknown[]) {
  try {
    return await pool.query(text, values);
  } catch (err) {
    throw dbError(err);
  }
}

export async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    throw dbError(err);
  }
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw isOverlayError(err) ? err : dbError(err);
  } finally {
    client.release();
  }
}

/** Map a PostgreSQL error to an OverlayError the editor can act on. */
export function dbError(err: unknown): OverlayError {
  const code = (err as { code?: string } | null)?.code;
  if (code === '23505') return new OverlayError('exists', 'That name is already taken');
  // A foreign-key violation here is a style delete racing an attach.
  if (code === '23503') return new OverlayError('in_use', 'The style is used by an overlay');
  if (code && /^(22|23)/.test(code))
    return new OverlayError('invalid', String((err as Error).message));
  return new OverlayError(
    'unavailable',
    `Overlay storage unavailable: ${String((err as Error)?.message ?? err)}`,
  );
}

/** Before an agent's write: keep what is there, unless an earlier write already kept a person's version. */
export async function keepBackup(
  c: PoolClient,
  t: FileTable,
  ownerId: number,
  path: string,
): Promise<void> {
  await c.query(
    `INSERT INTO ${t.backups} (${t.owner}, path, content)
     VALUES ($1, $2, (SELECT content FROM ${t.table} WHERE ${t.owner} = $1 AND path = $2))
     ON CONFLICT (${t.owner}, path) DO NOTHING`,
    [ownerId, path],
  );
}

/** A person saved, renamed or deleted the file: their choice stands, and there is nothing to put back. */
export async function dropBackups(
  c: PoolClient,
  t: FileTable,
  ownerId: number,
  paths: string[],
): Promise<void> {
  await c.query(`DELETE FROM ${t.backups} WHERE ${t.owner} = $1 AND path = ANY($2::text[])`, [
    ownerId,
    paths,
  ]);
}
