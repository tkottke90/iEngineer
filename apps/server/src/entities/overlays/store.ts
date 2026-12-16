// Ported from apps/hub-server/src/overlays/store.ts (Docs/Specs/server-overlays-serving.md).
import type { Pool } from 'pg';
import {
  ENTRY_TEMPLATE,
  LIMITS,
  OVERLAY_KINDS,
  OverlayError,
  STARTER_CSS,
  STARTER_STYLE_CSS,
  STARTER_TEMPLATE,
  STYLE_ENTRY,
  STYLE_KINDS,
  validateFile,
  validatePath,
  validateSlug,
} from './files.js';
import {
  OVERLAY_FILES,
  STYLE_FILES,
  checkTotals,
  insertFile,
  query,
  toFile,
  tx,
  type FileTable,
  type StoredFile,
} from './file-rows.js';

export type OverlayFile = StoredFile;

// Shared with the frontend's overlay and style pages.
import type { OverlayRecord, StyleRecord } from '@iracing-engineer/types';
export type { OverlayRecord, StyleRecord };

/** A user as the store names them: an owner or a viewer. */
export interface Principal {
  id: number;
  displayName: string;
}

/** Who owns an overlay or style and who may view it (Docs/Specs/overlay-ownership.md). Null owner: unowned. */
export interface Grants {
  ownerId: number | null;
  ownerName: string | null;
  viewers: { users: Principal[]; groups: string[] };
}

/** The viewers an owner shares with: users by id, OIDC groups by name. */
export interface ViewerSet {
  userIds: number[];
  groups: string[];
}

export interface OverlayBundle {
  meta: OverlayRecord;
  files: Map<string, OverlayFile>;
  grants: Grants;
}

export interface StyleBundle {
  meta: StyleRecord;
  files: Map<string, OverlayFile>;
  grants: Grants;
}

type Kind = 'overlay' | 'style';

const VIEWER_TABLES = {
  overlay: { table: 'overlay_viewers', item: 'overlay_id' },
  style: { table: 'overlay_style_viewers', item: 'style_id' },
} as const;

export interface SettingsPatch {
  slug?: string;
  name?: string;
  width?: number | null;
  height?: number | null;
  pollMs?: number;
  live?: boolean;
  styleSlug?: string | null;
}

export interface StylePatch {
  slug?: string;
  name?: string;
}

type Row = Record<string, unknown>;

const toMeta = (r: Row, styleSlugOf: (id: number) => string | null): OverlayRecord => ({
  id: Number(r.id),
  slug: String(r.slug),
  name: String(r.name),
  width: r.width === null ? null : Number(r.width),
  height: r.height === null ? null : Number(r.height),
  pollMs: Number(r.poll_ms),
  live: Boolean(r.live),
  styleSlug:
    r.style_id === null || r.style_id === undefined ? null : styleSlugOf(Number(r.style_id)),
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const toStyleMeta = (r: Row): StyleRecord => ({
  id: Number(r.id),
  slug: String(r.slug),
  name: String(r.name),
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const ownerOf = (owner: Principal | null | undefined): Grants => ({
  ownerId: owner?.id ?? null,
  ownerName: owner?.displayName ?? null,
  viewers: { users: [], groups: [] },
});

const grantsOf = (r: Row): Grants =>
  ownerOf(
    r.owner_id === null || r.owner_id === undefined
      ? null
      : { id: Number(r.owner_id), displayName: String(r.owner_name ?? '') },
  );

function addViewer(grants: Grants | undefined, r: Row): void {
  if (!grants) return;
  if (r.user_id !== null && r.user_id !== undefined) {
    grants.viewers.users.push({ id: Number(r.user_id), displayName: String(r.user_name ?? '') });
  } else if (r.group_name !== null && r.group_name !== undefined) {
    grants.viewers.groups.push(String(r.group_name));
  }
}

/** One bundle's files, as the shared file operations see them. */
interface FileTarget {
  id: number;
  files: Map<string, OverlayFile>;
  rows: FileTable;
  ownerTable: 'overlays' | 'overlay_styles';
  entry: string;
  entryLabel: string;
  kinds: readonly string[];
  what: string;
  touch(updatedAt: number): void;
  changed(): void;
}

/**
 * Overlays, shared styles and their files. Everything is cached in memory so
 * serving never touches PostgreSQL (the live-path invariant); writes go to
 * PostgreSQL first and update the cache only after they commit. While
 * PostgreSQL is down, reads keep working from the cache and writes fail with
 * `unavailable`.
 */
export class OverlayStore {
  private bundles = new Map<string, OverlayBundle>();
  private styles = new Map<string, StyleBundle>();
  private loaded = false;
  private listeners = new Set<(slug: string) => void>();

  constructor(private readonly pool: Pool) {}

  get ready(): boolean {
    return this.loaded;
  }

  /** Called with the slug of any overlay whose content, settings or style changed. */
  onChange(listener: (slug: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async load(): Promise<void> {
    const [styles, styleFiles, styleViewers, overlays, files, viewers] = await Promise.all([
      this.pool.query(
        'SELECT s.*, u."displayName" AS owner_name FROM overlay_styles s LEFT JOIN users u ON u.id = s.owner_id',
      ),
      this.pool.query('SELECT * FROM overlay_style_files'),
      this.pool.query(
        `SELECT v.style_id, v.user_id, v.group_name, u."displayName" AS user_name
           FROM overlay_style_viewers v LEFT JOIN users u ON u.id = v.user_id ORDER BY v.id`,
      ),
      this.pool.query(
        'SELECT o.*, u."displayName" AS owner_name FROM overlays o LEFT JOIN users u ON u.id = o.owner_id',
      ),
      this.pool.query('SELECT * FROM overlay_files'),
      this.pool.query(
        `SELECT v.overlay_id, v.user_id, v.group_name, u."displayName" AS user_name
           FROM overlay_viewers v LEFT JOIN users u ON u.id = v.user_id ORDER BY v.id`,
      ),
    ]);
    const stylesById = new Map<number, StyleBundle>();
    const nextStyles = new Map<string, StyleBundle>();
    for (const r of styles.rows) {
      const style = { meta: toStyleMeta(r), files: new Map<string, OverlayFile>(), grants: grantsOf(r) };
      stylesById.set(style.meta.id, style);
      nextStyles.set(style.meta.slug, style);
    }
    for (const r of styleFiles.rows) {
      stylesById.get(Number(r.style_id))?.files.set(String(r.path), toFile(r));
    }
    for (const r of styleViewers.rows) addViewer(stylesById.get(Number(r.style_id))?.grants, r);
    const styleSlugOf = (id: number) => stylesById.get(id)?.meta.slug ?? null;
    const byId = new Map<number, OverlayBundle>();
    const next = new Map<string, OverlayBundle>();
    for (const r of overlays.rows) {
      const bundle = {
        meta: toMeta(r, styleSlugOf),
        files: new Map<string, OverlayFile>(),
        grants: grantsOf(r),
      };
      byId.set(bundle.meta.id, bundle);
      next.set(bundle.meta.slug, bundle);
    }
    for (const r of files.rows) {
      byId.get(Number(r.overlay_id))?.files.set(String(r.path), toFile(r));
    }
    for (const r of viewers.rows) addViewer(byId.get(Number(r.overlay_id))?.grants, r);
    this.styles = nextStyles;
    this.bundles = next;
    this.loaded = true;
  }

  list(): OverlayRecord[] {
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

  listStyles(): StyleRecord[] {
    return [...this.styles.values()]
      .map((s) => s.meta)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getStyle(slug: string | null | undefined): StyleBundle | undefined {
    return slug ? this.styles.get(slug) : undefined;
  }

  requireStyle(slug: string): StyleBundle {
    const s = this.styles.get(slug);
    if (!s) throw new OverlayError('not_found', `Style "${slug}" not found`);
    return s;
  }

  /** Overlays with this style attached, by name. */
  overlaysUsing(styleSlug: string): OverlayRecord[] {
    return this.list().filter((m) => m.styleSlug === styleSlug);
  }

  /** Who owns and views an overlay. */
  grantsOf(slug: string): Grants {
    return this.require(slug).grants;
  }

  /** Who owns and views a style. */
  styleGrantsOf(slug: string): Grants {
    return this.requireStyle(slug).grants;
  }

  // ── Ownership ─────────────────────────────────────────────────────────────

  /** Replace who may view an overlay or style. Every user id must exist. */
  async setViewers(kind: Kind, slug: string, set: ViewerSet): Promise<Grants> {
    this.assertReady();
    const item = kind === 'overlay' ? this.require(slug) : this.requireStyle(slug);
    const { table, item: column } = VIEWER_TABLES[kind];
    const userIds = [...new Set(set.userIds)];
    const groups = [...new Set(set.groups)];
    const users = await tx(this.pool, async (c) => {
      const found = userIds.length
        ? (await c.query('SELECT id, "displayName" FROM users WHERE id = ANY($1::int[])', [userIds])).rows
        : [];
      const names = new Map(found.map((r) => [Number(r.id), String(r.displayName)]));
      const missing = userIds.filter((id) => !names.has(id));
      if (missing.length) throw new OverlayError('invalid', `No user with id ${missing.join(', ')}`);
      await c.query(`DELETE FROM ${table} WHERE ${column} = $1`, [item.meta.id]);
      for (const id of userIds) {
        await c.query(`INSERT INTO ${table} (${column}, user_id) VALUES ($1, $2)`, [item.meta.id, id]);
      }
      for (const group of groups) {
        await c.query(`INSERT INTO ${table} (${column}, group_name) VALUES ($1, $2)`, [item.meta.id, group]);
      }
      return userIds.map((id) => ({ id, displayName: names.get(id) ?? '' }));
    });
    item.grants.viewers = { users, groups };
    return item.grants;
  }

  /**
   * Give every unowned overlay and style to this user; the first sign-in after ownership landed claims what existed
   * before it. Does nothing while the store has not loaded. Resolves to the number claimed.
   */
  async claim(user: Principal): Promise<number> {
    if (!this.loaded) return 0;
    const { overlays, styles } = await tx(this.pool, async (c) => ({
      overlays: (await c.query('UPDATE overlays SET owner_id = $1 WHERE owner_id IS NULL RETURNING id', [user.id])).rows,
      styles: (await c.query('UPDATE overlay_styles SET owner_id = $1 WHERE owner_id IS NULL RETURNING id', [user.id]))
        .rows,
    }));
    const claim = (items: Iterable<OverlayBundle | StyleBundle>, rows: Row[]) => {
      const ids = new Set(rows.map((r) => Number(r.id)));
      for (const item of items) {
        if (!ids.has(item.meta.id)) continue;
        item.grants.ownerId = user.id;
        item.grants.ownerName = user.displayName;
      }
    };
    claim(this.bundles.values(), overlays);
    claim(this.styles.values(), styles);
    return overlays.length + styles.length;
  }

  // ── Overlay writes ────────────────────────────────────────────────────────

  async create(input: {
    slug: string;
    name: string;
    width?: number | null;
    height?: number | null;
    files?: Array<{ path: string; content: Buffer }>;
    owner?: Principal | null;
  }): Promise<OverlayRecord> {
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
    checkTotals(
      prepared.map((f) => f.content.length),
      0,
      LIMITS.overlayBytes,
      'An overlay',
    );

    const { meta, rows } = await tx(this.pool, async (c) => {
      const o = await c.query(
        `INSERT INTO overlays (slug, name, width, height, owner_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [
          input.slug,
          input.name.trim() || input.slug,
          input.width ?? null,
          input.height ?? null,
          input.owner?.id ?? null,
        ],
      );
      const meta = toMeta(o.rows[0], () => null);
      const rows: OverlayFile[] = [];
      for (const f of prepared) {
        rows.push(
          await insertFile(c, OVERLAY_FILES, meta.id, f.path, f.content, f.kind.contentType),
        );
      }
      return { meta, rows };
    });
    this.bundles.set(meta.slug, {
      meta,
      files: new Map(rows.map((r) => [r.path, r])),
      grants: ownerOf(input.owner),
    });
    this.emit(meta.slug);
    return meta;
  }

  /** Copy an overlay; the copy belongs to `owner` and has no viewers. */
  async duplicate(
    slug: string,
    newSlug: string,
    newName: string,
    owner: Principal | null = null,
  ): Promise<OverlayRecord> {
    const src = this.require(slug);
    const meta = await this.create({
      slug: newSlug,
      name: newName,
      owner,
      width: src.meta.width,
      height: src.meta.height,
      files: [...src.files.values()].map((f) => ({ path: f.path, content: f.content })),
    });
    return this.updateSettings(meta.slug, {
      pollMs: src.meta.pollMs,
      live: src.meta.live,
      styleSlug: src.meta.styleSlug,
    });
  }

  async updateSettings(slug: string, patch: SettingsPatch): Promise<OverlayRecord> {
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
    const style = next.styleSlug === null ? null : this.styles.get(next.styleSlug);
    if (style === undefined) {
      throw new OverlayError('invalid', `Style "${next.styleSlug}" does not exist`);
    }
    const r = await query(
      this.pool,
      `UPDATE overlays SET slug = $2, name = $3, width = $4, height = $5, poll_ms = $6, live = $7,
         style_id = $8, updated_at = now() WHERE id = $1 RETURNING *`,
      [
        b.meta.id,
        next.slug,
        next.name.trim() || next.slug,
        next.width,
        next.height,
        next.pollMs,
        next.live,
        style?.meta.id ?? null,
      ],
    );
    const meta = toMeta(r.rows[0], () => style?.meta.slug ?? null);
    this.bundles.delete(slug);
    this.bundles.set(meta.slug, { meta, files: b.files, grants: b.grants });
    this.emit(slug);
    if (meta.slug !== slug) this.emit(meta.slug);
    return meta;
  }

  async delete(slug: string): Promise<void> {
    this.assertReady();
    const b = this.require(slug);
    await query(this.pool, 'DELETE FROM overlays WHERE id = $1', [b.meta.id]);
    this.bundles.delete(slug);
    this.emit(slug);
  }

  /**
   * Create or overwrite a file. `expectedEtag`: the etag the editor last saw
   * (null = the file must not exist yet; undefined = skip the check). A
   * mismatch is a `conflict`: someone else saved in between.
   */
  saveFile(
    slug: string,
    path: string,
    content: Buffer,
    expectedEtag?: string | null,
  ): Promise<OverlayFile> {
    return this.saveIn(this.overlayTarget(slug), path, content, expectedEtag);
  }

  renameFile(slug: string, from: string, to: string): Promise<void> {
    return this.renameIn(this.overlayTarget(slug), from, to);
  }

  deleteFile(slug: string, path: string): Promise<void> {
    return this.deleteIn(this.overlayTarget(slug), path);
  }

  // ── Style writes ──────────────────────────────────────────────────────────

  async createStyle(input: {
    slug: string;
    name: string;
    files?: Array<{ path: string; content: Buffer }>;
    owner?: Principal | null;
  }): Promise<StyleRecord> {
    this.assertReady();
    validateSlug(input.slug);
    if (this.styles.has(input.slug)) {
      throw new OverlayError('exists', `A style with slug "${input.slug}" already exists`);
    }
    if (this.styles.size >= LIMITS.styles) {
      throw new OverlayError('limit', `At most ${LIMITS.styles} styles`);
    }
    const files = input.files ?? [{ path: STYLE_ENTRY, content: Buffer.from(STARTER_STYLE_CSS) }];
    if (!files.some((f) => f.path === STYLE_ENTRY)) {
      throw new OverlayError('invalid', `A style needs ${STYLE_ENTRY}`);
    }
    const prepared = files.map((f) => ({
      ...f,
      kind: validateFile(f.path, f.content, STYLE_KINDS),
    }));
    checkTotals(
      prepared.map((f) => f.content.length),
      0,
      LIMITS.overlayBytes,
      'A style',
    );

    const { meta, rows } = await tx(this.pool, async (c) => {
      const s = await c.query(
        `INSERT INTO overlay_styles (slug, name, owner_id) VALUES ($1, $2, $3) RETURNING *`,
        [input.slug, input.name.trim() || input.slug, input.owner?.id ?? null],
      );
      const meta = toStyleMeta(s.rows[0]);
      const rows: OverlayFile[] = [];
      for (const f of prepared) {
        rows.push(await insertFile(c, STYLE_FILES, meta.id, f.path, f.content, f.kind.contentType));
      }
      return { meta, rows };
    });
    this.styles.set(meta.slug, {
      meta,
      files: new Map(rows.map((r) => [r.path, r])),
      grants: ownerOf(input.owner),
    });
    return meta;
  }

  /** Copy a style; the copy belongs to `owner` and has no viewers. */
  duplicateStyle(
    slug: string,
    newSlug: string,
    newName: string,
    owner: Principal | null = null,
  ): Promise<StyleRecord> {
    const src = this.requireStyle(slug);
    return this.createStyle({
      slug: newSlug,
      name: newName,
      owner,
      files: [...src.files.values()].map((f) => ({ path: f.path, content: f.content })),
    });
  }

  /** Rename a style or change its slug; attached overlays follow (they link by id). */
  async updateStyle(slug: string, patch: StylePatch): Promise<StyleRecord> {
    this.assertReady();
    const s = this.requireStyle(slug);
    const next = { ...s.meta, ...patch };
    if (patch.slug !== undefined && patch.slug !== slug) {
      validateSlug(patch.slug);
      if (this.styles.has(patch.slug)) {
        throw new OverlayError('exists', `A style with slug "${patch.slug}" already exists`);
      }
    }
    const r = await query(
      this.pool,
      `UPDATE overlay_styles SET slug = $2, name = $3, updated_at = now() WHERE id = $1 RETURNING *`,
      [s.meta.id, next.slug, next.name.trim() || next.slug],
    );
    const meta = toStyleMeta(r.rows[0]);
    const users = this.overlaysUsing(slug);
    this.styles.delete(slug);
    this.styles.set(meta.slug, { meta, files: s.files, grants: s.grants });
    for (const m of users) {
      m.styleSlug = meta.slug;
      this.emit(m.slug);
    }
    return meta;
  }

  /**
   * Delete a style no overlay uses. A refusal names the overlays `canSee` allows and counts the rest, so it never
   * reveals an overlay the caller has no access to.
   */
  async deleteStyle(slug: string, canSee: (overlay: OverlayBundle) => boolean = () => true): Promise<void> {
    this.assertReady();
    const s = this.requireStyle(slug);
    const users = [...this.bundles.values()]
      .filter((b) => b.meta.styleSlug === slug)
      .sort((a, b) => a.meta.name.localeCompare(b.meta.name));
    if (users.length) {
      const named = users.filter(canSee).map((b) => b.meta.name);
      const hidden = users.length - named.length;
      const others = `${hidden} other overlay${hidden === 1 ? '' : 's'}`;
      const list = hidden === 0 ? named.join(', ') : named.length ? `${named.join(', ')} and ${others}` : others;
      throw new OverlayError(
        'in_use',
        `Style "${s.meta.name}" is used by ${list}. Detach it from those overlays first.`,
      );
    }
    await query(this.pool, 'DELETE FROM overlay_styles WHERE id = $1', [s.meta.id]);
    this.styles.delete(slug);
  }

  saveStyleFile(
    slug: string,
    path: string,
    content: Buffer,
    expectedEtag?: string | null,
  ): Promise<OverlayFile> {
    return this.saveIn(this.styleTarget(slug), path, content, expectedEtag);
  }

  renameStyleFile(slug: string, from: string, to: string): Promise<void> {
    return this.renameIn(this.styleTarget(slug), from, to);
  }

  deleteStyleFile(slug: string, path: string): Promise<void> {
    return this.deleteIn(this.styleTarget(slug), path);
  }

  // ── Shared file operations ────────────────────────────────────────────────

  private overlayTarget(slug: string): FileTarget {
    this.assertReady();
    const b = this.require(slug);
    return {
      id: b.meta.id,
      files: b.files,
      rows: OVERLAY_FILES,
      ownerTable: 'overlays',
      entry: ENTRY_TEMPLATE,
      entryLabel: 'template',
      kinds: OVERLAY_KINDS,
      what: 'overlay',
      touch: (t) => (b.meta.updatedAt = t),
      changed: () => this.emit(b.meta.slug),
    };
  }

  private styleTarget(slug: string): FileTarget {
    this.assertReady();
    const s = this.requireStyle(slug);
    return {
      id: s.meta.id,
      files: s.files,
      rows: STYLE_FILES,
      ownerTable: 'overlay_styles',
      entry: STYLE_ENTRY,
      entryLabel: 'stylesheet',
      kinds: STYLE_KINDS,
      what: 'style',
      touch: (t) => (s.meta.updatedAt = t),
      changed: () => {
        for (const m of this.overlaysUsing(s.meta.slug)) this.emit(m.slug);
      },
    };
  }

  private async saveIn(
    t: FileTarget,
    path: string,
    content: Buffer,
    expectedEtag?: string | null,
  ): Promise<OverlayFile> {
    const kind = validateFile(path, content, t.kinds);
    const existing = t.files.get(path);
    if (expectedEtag !== undefined && (existing?.etag ?? null) !== expectedEtag) {
      throw new OverlayError(
        'conflict',
        existing
          ? `"${path}" was changed elsewhere since you opened it`
          : `"${path}" no longer exists`,
      );
    }
    if (!existing && t.files.size >= LIMITS.filesPerOverlay) {
      throw new OverlayError('limit', `At most ${LIMITS.filesPerOverlay} files per ${t.what}`);
    }
    checkTotals(
      [...t.files.values()].filter((f) => f.path !== path).map((f) => f.size),
      content.length,
      LIMITS.overlayBytes,
      t.what === 'style' ? 'A style' : 'An overlay',
    );
    const file = await tx(this.pool, async (c) => {
      const f = await insertFile(c, t.rows, t.id, path, content, kind.contentType);
      await c.query(`UPDATE ${t.ownerTable} SET updated_at = now() WHERE id = $1`, [t.id]);
      return f;
    });
    t.files.set(path, file);
    t.touch(file.updatedAt);
    t.changed();
    return file;
  }

  private async renameIn(t: FileTarget, from: string, to: string): Promise<void> {
    const file = t.files.get(from);
    if (!file) throw new OverlayError('not_found', `"${from}" not found`);
    validateFile(to, file.content, t.kinds);
    if (t.files.has(to)) throw new OverlayError('exists', `"${to}" already exists`);
    if (from === t.entry) {
      throw new OverlayError('invalid', `${t.entry} is the entry ${t.entryLabel}`);
    }
    await query(
      this.pool,
      `UPDATE ${t.rows.table} SET path = $3 WHERE ${t.rows.owner} = $1 AND path = $2`,
      [t.id, from, to],
    );
    t.files.delete(from);
    t.files.set(to, { ...file, path: to });
    t.changed();
  }

  private async deleteIn(t: FileTarget, path: string): Promise<void> {
    validatePath(path);
    if (path === t.entry) {
      throw new OverlayError(
        'invalid',
        `${t.entry} is the entry ${t.entryLabel} and cannot be deleted`,
      );
    }
    if (!t.files.has(path)) throw new OverlayError('not_found', `"${path}" not found`);
    await query(this.pool, `DELETE FROM ${t.rows.table} WHERE ${t.rows.owner} = $1 AND path = $2`, [
      t.id,
      path,
    ]);
    t.files.delete(path);
    t.changed();
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private assertReady(): void {
    if (!this.loaded) {
      throw new OverlayError(
        'unavailable',
        'Overlay storage is not available (PostgreSQL not loaded yet)',
      );
    }
  }

  private emit(slug: string): void {
    for (const l of this.listeners) l(slug);
  }
}
