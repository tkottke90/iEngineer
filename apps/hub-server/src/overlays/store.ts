import type { Pool, PoolClient } from 'pg';
import {
  ENTRY_TEMPLATE,
  LIMITS,
  OverlayError,
  isOverlayError,
  STARTER_CSS,
  STARTER_TEMPLATE,
  etagOf,
  validateFile,
  validatePath,
  validateSlug,
} from './files.js';

export interface OverlayMeta {
  id: number;
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  pollMs: number;
  live: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface OverlayFile {
  path: string;
  content: Buffer;
  contentType: string;
  size: number;
  etag: string;
  updatedAt: number;
}

export interface OverlayBundle {
  meta: OverlayMeta;
  files: Map<string, OverlayFile>;
}

export interface SettingsPatch {
  slug?: string;
  name?: string;
  width?: number | null;
  height?: number | null;
  pollMs?: number;
  live?: boolean;
}

type Row = Record<string, unknown>;

const toMeta = (r: Row): OverlayMeta => ({
  id: Number(r.id),
  slug: String(r.slug),
  name: String(r.name),
  width: r.width === null ? null : Number(r.width),
  height: r.height === null ? null : Number(r.height),
  pollMs: Number(r.poll_ms),
  live: Boolean(r.live),
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const toFile = (r: Row): OverlayFile => ({
  path: String(r.path),
  content: r.content as Buffer,
  contentType: String(r.content_type),
  size: Number(r.size),
  etag: String(r.etag),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

/**
 * Overlays and their files. Everything is cached in memory so serving never
 * touches PostgreSQL (the live-path invariant); writes go to PostgreSQL first
 * and update the cache only after they commit. While PostgreSQL is down,
 * reads keep working from the cache and writes fail with `unavailable`.
 */
export class OverlayStore {
  private bundles = new Map<string, OverlayBundle>();
  private loaded = false;
  private listeners = new Set<(slug: string) => void>();

  constructor(private readonly pool: Pool) {}

  get ready(): boolean {
    return this.loaded;
  }

  /** Called with the slug of any overlay whose content or settings changed. */
  onChange(listener: (slug: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async load(): Promise<void> {
    const [overlays, files] = await Promise.all([
      this.pool.query('SELECT * FROM overlays'),
      this.pool.query('SELECT * FROM overlay_files'),
    ]);
    const byId = new Map<number, OverlayBundle>();
    const next = new Map<string, OverlayBundle>();
    for (const r of overlays.rows) {
      const bundle = { meta: toMeta(r), files: new Map<string, OverlayFile>() };
      byId.set(bundle.meta.id, bundle);
      next.set(bundle.meta.slug, bundle);
    }
    for (const r of files.rows) {
      byId.get(Number(r.overlay_id))?.files.set(String(r.path), toFile(r));
    }
    this.bundles = next;
    this.loaded = true;
  }

  list(): OverlayMeta[] {
    return [...this.bundles.values()]
      .map((b) => b.meta)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(slug: string): OverlayBundle | undefined {
    return this.bundles.get(slug);
  }

  require(slug: string): OverlayBundle {
    const b = this.bundles.get(slug);
    if (!b) throw new OverlayError('not_found', `Overlay "${slug}" not found`);
    return b;
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  async create(input: {
    slug: string;
    name: string;
    width?: number | null;
    height?: number | null;
    files?: Array<{ path: string; content: Buffer }>;
  }): Promise<OverlayMeta> {
    this.assertReady();
    validateSlug(input.slug);
    if (this.bundles.has(input.slug)) {
      throw new OverlayError('exists', `An overlay with slug "${input.slug}" already exists`);
    }
    if (this.bundles.size >= LIMITS.overlays) {
      throw new OverlayError('limit', `At most ${LIMITS.overlays} overlays`);
    }
    const files = input.files ?? [
      { path: ENTRY_TEMPLATE, content: Buffer.from(STARTER_TEMPLATE) },
      { path: 'style.css', content: Buffer.from(STARTER_CSS) },
    ];
    const prepared = files.map((f) => ({ ...f, kind: validateFile(f.path, f.content) }));
    this.checkTotals(prepared.map((f) => f.content.length));

    const { meta, rows } = await this.tx(async (c) => {
      const o = await c.query(
        `INSERT INTO overlays (slug, name, width, height) VALUES ($1, $2, $3, $4) RETURNING *`,
        [input.slug, input.name.trim() || input.slug, input.width ?? null, input.height ?? null],
      );
      const meta = toMeta(o.rows[0]);
      const rows: OverlayFile[] = [];
      for (const f of prepared) {
        rows.push(await this.insertFile(c, meta.id, f.path, f.content, f.kind.contentType));
      }
      return { meta, rows };
    });
    this.bundles.set(meta.slug, { meta, files: new Map(rows.map((r) => [r.path, r])) });
    this.emit(meta.slug);
    return meta;
  }

  async duplicate(slug: string, newSlug: string, newName: string): Promise<OverlayMeta> {
    const src = this.require(slug);
    const meta = await this.create({
      slug: newSlug,
      name: newName,
      width: src.meta.width,
      height: src.meta.height,
      files: [...src.files.values()].map((f) => ({ path: f.path, content: f.content })),
    });
    return this.updateSettings(meta.slug, { pollMs: src.meta.pollMs, live: src.meta.live });
  }

  async updateSettings(slug: string, patch: SettingsPatch): Promise<OverlayMeta> {
    this.assertReady();
    const b = this.require(slug);
    const next = { ...b.meta, ...patch };
    if (patch.slug !== undefined && patch.slug !== slug) {
      validateSlug(patch.slug);
      if (this.bundles.has(patch.slug)) {
        throw new OverlayError('exists', `An overlay with slug "${patch.slug}" already exists`);
      }
    }
    if (next.pollMs < 250)
      throw new OverlayError('invalid', 'Poll interval must be at least 250 ms');
    for (const [k, v, max] of [
      ['width', next.width, 7680],
      ['height', next.height, 4320],
    ] as const) {
      if (v !== null && (!Number.isInteger(v) || v < 1 || v > max)) {
        throw new OverlayError('invalid', `${k} must be between 1 and ${max}`);
      }
    }
    const r = await this.query(
      `UPDATE overlays SET slug = $2, name = $3, width = $4, height = $5, poll_ms = $6, live = $7,
         updated_at = now() WHERE id = $1 RETURNING *`,
      [
        b.meta.id,
        next.slug,
        next.name.trim() || next.slug,
        next.width,
        next.height,
        next.pollMs,
        next.live,
      ],
    );
    const meta = toMeta(r.rows[0]);
    this.bundles.delete(slug);
    this.bundles.set(meta.slug, { meta, files: b.files });
    this.emit(slug);
    if (meta.slug !== slug) this.emit(meta.slug);
    return meta;
  }

  async delete(slug: string): Promise<void> {
    this.assertReady();
    const b = this.require(slug);
    await this.query('DELETE FROM overlays WHERE id = $1', [b.meta.id]);
    this.bundles.delete(slug);
    this.emit(slug);
  }

  /**
   * Create or overwrite a file. `expectedEtag`: the etag the editor last saw
   * (null = the file must not exist yet; undefined = skip the check). A
   * mismatch is a `conflict` — someone else saved in between.
   */
  async saveFile(
    slug: string,
    path: string,
    content: Buffer,
    expectedEtag?: string | null,
  ): Promise<OverlayFile> {
    this.assertReady();
    const b = this.require(slug);
    const kind = validateFile(path, content);
    const existing = b.files.get(path);
    if (expectedEtag !== undefined && (existing?.etag ?? null) !== expectedEtag) {
      throw new OverlayError(
        'conflict',
        existing
          ? `"${path}" was changed elsewhere since you opened it`
          : `"${path}" no longer exists`,
      );
    }
    if (!existing && b.files.size >= LIMITS.filesPerOverlay) {
      throw new OverlayError('limit', `At most ${LIMITS.filesPerOverlay} files per overlay`);
    }
    this.checkTotals(
      [...b.files.values()].filter((f) => f.path !== path).map((f) => f.size),
      content.length,
    );
    const file = await this.tx(async (c) => {
      const f = await this.insertFile(c, b.meta.id, path, content, kind.contentType);
      await c.query('UPDATE overlays SET updated_at = now() WHERE id = $1', [b.meta.id]);
      return f;
    });
    b.files.set(path, file);
    b.meta.updatedAt = file.updatedAt;
    this.emit(slug);
    return file;
  }

  async renameFile(slug: string, from: string, to: string): Promise<void> {
    this.assertReady();
    const b = this.require(slug);
    const file = b.files.get(from);
    if (!file) throw new OverlayError('not_found', `"${from}" not found`);
    validateFile(to, file.content);
    if (b.files.has(to)) throw new OverlayError('exists', `"${to}" already exists`);
    if (from === 'index.njk') throw new OverlayError('invalid', 'index.njk is the entry template');
    await this.query('UPDATE overlay_files SET path = $3 WHERE overlay_id = $1 AND path = $2', [
      b.meta.id,
      from,
      to,
    ]);
    b.files.delete(from);
    b.files.set(to, { ...file, path: to });
    this.emit(slug);
  }

  async deleteFile(slug: string, path: string): Promise<void> {
    this.assertReady();
    const b = this.require(slug);
    validatePath(path);
    if (path === ENTRY_TEMPLATE) {
      throw new OverlayError('invalid', 'index.njk is the entry template and cannot be deleted');
    }
    if (!b.files.has(path)) throw new OverlayError('not_found', `"${path}" not found`);
    await this.query('DELETE FROM overlay_files WHERE overlay_id = $1 AND path = $2', [
      b.meta.id,
      path,
    ]);
    b.files.delete(path);
    this.emit(slug);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async insertFile(
    c: PoolClient,
    overlayId: number,
    path: string,
    content: Buffer,
    contentType: string,
  ): Promise<OverlayFile> {
    const r = await c.query(
      `INSERT INTO overlay_files (overlay_id, path, content, content_type, size, etag)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (overlay_id, path) DO UPDATE SET content = EXCLUDED.content,
         content_type = EXCLUDED.content_type, size = EXCLUDED.size, etag = EXCLUDED.etag,
         updated_at = now()
       RETURNING *`,
      [overlayId, path, content, contentType, content.length, etagOf(content)],
    );
    return toFile(r.rows[0]);
  }

  private checkTotals(existingSizes: number[], extra = 0): void {
    const total = existingSizes.reduce((a, b) => a + b, 0) + extra;
    if (total > LIMITS.overlayBytes) {
      throw new OverlayError(
        'limit',
        `An overlay can hold at most ${LIMITS.overlayBytes / 1024 / 1024} MB`,
      );
    }
  }

  private assertReady(): void {
    if (!this.loaded) {
      throw new OverlayError(
        'unavailable',
        'Overlay storage is not available (PostgreSQL not loaded yet)',
      );
    }
  }

  private async query(text: string, values: unknown[]) {
    try {
      return await this.pool.query(text, values);
    } catch (err) {
      throw dbError(err);
    }
  }

  private async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    let client: PoolClient;
    try {
      client = await this.pool.connect();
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

  private emit(slug: string): void {
    for (const l of this.listeners) l(slug);
  }
}

function dbError(err: unknown): OverlayError {
  const code = (err as { code?: string } | null)?.code;
  if (code === '23505') return new OverlayError('exists', 'That name is already taken');
  if (code && /^(22|23)/.test(code))
    return new OverlayError('invalid', String((err as Error).message));
  return new OverlayError(
    'unavailable',
    `Overlay storage unavailable: ${String((err as Error)?.message ?? err)}`,
  );
}
