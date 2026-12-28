// Ported from apps/hub-server/src/overlays/store.ts (Docs/Specs/server-overlays-serving.md).
import { randomBytes } from 'node:crypto';
import type { AgentChange } from '@iracing-engineer/types';
import type { Pool } from 'pg';
import { accessOf, type Caller } from './access.js';
import {
  ENTRY_TEMPLATE,
  LIMITS,
  OVERLAY_KINDS,
  notFound,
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
  dropBackups,
  keepBackup,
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

/** An owner as create and duplicate take them: their public id names the item's path. */
export interface OwnerRef extends Principal {
  publicId: string;
}

/** What the store keeps of every user: for paths and for checking OBS URLs, which carry no token. */
export interface StoreUser extends OwnerRef {
  groups: readonly string[];
}

/** Who owns an overlay or style and who may view it (Docs/Specs/overlay-ownership.md). Null owner: unowned. */
export interface Grants {
  ownerId: number | null;
  ownerName: string | null;
  /** The owner's public id, kept by the index. */
  ownerPublicId: string | null;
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
  /** The attached style's id; `meta.stylePath` follows it when the style moves. */
  styleId: number | null;
}

export interface StyleBundle {
  meta: StyleRecord;
  files: Map<string, OverlayFile>;
  grants: Grants;
}

type Kind = 'overlay' | 'style';

/** Who is writing a file: an agent's write keeps what it replaces. */
export type Writer = 'person' | 'agent';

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
  /** The style to attach, by path; null detaches. */
  stylePath?: string | null;
}

export interface StylePatch {
  slug?: string;
  name?: string;
}

type Row = Record<string, unknown>;

/**
 * An item's path, `<owner public id>/<slug>` (Docs/Specs/overlay-public-urls.md). An unowned item, which no route can
 * reach, sits under `_<id>`: unowned slugs need not be unique, and `_` never starts a public id.
 */
export function pathOf(ownerPublicId: string | null, slug: string, id: number): string {
  return ownerPublicId ? `${ownerPublicId}/${slug}` : `_${id}/${slug}`;
}

const nullableId = (v: unknown) => (v === null || v === undefined ? null : Number(v));

// `path` and `stylePath` are filled by the index once the owners are known.
const toMeta = (r: Row): OverlayRecord => ({
  id: Number(r.id),
  slug: String(r.slug),
  path: '',
  name: String(r.name),
  width: r.width === null ? null : Number(r.width),
  height: r.height === null ? null : Number(r.height),
  pollMs: Number(r.poll_ms),
  live: Boolean(r.live),
  stylePath: null,
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const toStyleMeta = (r: Row): StyleRecord => ({
  id: Number(r.id),
  slug: String(r.slug),
  path: '',
  name: String(r.name),
  createdAt: new Date(r.created_at as string).getTime(),
  updatedAt: new Date(r.updated_at as string).getTime(),
});

const ownerOf = (owner: Principal | null | undefined): Grants => ({
  ownerId: owner?.id ?? null,
  ownerName: owner?.displayName ?? null,
  ownerPublicId: null,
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

/** A slug not in `taken`: the slug itself, else `<slug>-2`, `<slug>-3` …, cut to fit the 63-character limit. */
export function freeSlug(slug: string, taken: ReadonlySet<string>): string {
  if (!taken.has(slug)) return slug;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${slug.slice(0, 63 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** A new OBS URL key: 128 random bits as 22 base64url characters. */
const newKey = () => randomBytes(16).toString('base64url');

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
 *
 * Items are held by id and found by path (`<owner public id>/<slug>`); the path
 * index is rebuilt after any write that moves an item (a slug change, a claim).
 */
export class OverlayStore {
  private overlaysById = new Map<number, OverlayBundle>();
  private stylesById = new Map<number, StyleBundle>();
  private overlayByPath = new Map<string, OverlayBundle>();
  private styleByPath = new Map<string, StyleBundle>();
  private users = new Map<number, StoreUser>();
  /** OBS URL keys: the key → whose access to which overlay. */
  private keys = new Map<string, { overlayId: number; userId: number }>();
  /** `<overlay id>:<user id>` → that user's key. */
  private keyOf = new Map<string, string>();
  private loaded = false;
  private listeners = new Set<(path: string) => void>();

  constructor(private readonly pool: Pool) {}

  get ready(): boolean {
    return this.loaded;
  }

  /** Called with the path of any overlay whose content, settings or style changed. */
  onChange(listener: (path: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async load(): Promise<void> {
    const [styles, styleFiles, styleViewers, overlays, files, viewers, users, keys] =
      await Promise.all([
        this.pool.query(
          'SELECT s.*, COALESCE(u.chosen_name, u."displayName") AS owner_name FROM overlay_styles s LEFT JOIN users u ON u.id = s.owner_id',
        ),
        this.pool.query('SELECT * FROM overlay_style_files'),
        this.pool.query(
          `SELECT v.style_id, v.user_id, v.group_name, COALESCE(u.chosen_name, u."displayName") AS user_name
           FROM overlay_style_viewers v LEFT JOIN users u ON u.id = v.user_id ORDER BY v.id`,
        ),
        this.pool.query(
          'SELECT o.*, COALESCE(u.chosen_name, u."displayName") AS owner_name FROM overlays o LEFT JOIN users u ON u.id = o.owner_id',
        ),
        this.pool.query('SELECT * FROM overlay_files'),
        this.pool.query(
          `SELECT v.overlay_id, v.user_id, v.group_name, COALESCE(u.chosen_name, u."displayName") AS user_name
           FROM overlay_viewers v LEFT JOIN users u ON u.id = v.user_id ORDER BY v.id`,
        ),
        this.pool.query(
          'SELECT id, COALESCE(chosen_name, "displayName") AS "displayName", public_id, groups FROM users',
        ),
        this.pool.query('SELECT overlay_id, user_id, key FROM overlay_keys'),
      ]);
    const stylesById = new Map<number, StyleBundle>();
    for (const r of styles.rows) {
      stylesById.set(Number(r.id), { meta: toStyleMeta(r), files: new Map(), grants: grantsOf(r) });
    }
    for (const r of styleFiles.rows)
      stylesById.get(Number(r.style_id))?.files.set(String(r.path), toFile(r));
    for (const r of styleViewers.rows) addViewer(stylesById.get(Number(r.style_id))?.grants, r);
    const overlaysById = new Map<number, OverlayBundle>();
    for (const r of overlays.rows) {
      overlaysById.set(Number(r.id), {
        meta: toMeta(r),
        files: new Map(),
        grants: grantsOf(r),
        styleId: nullableId(r.style_id),
      });
    }
    for (const r of files.rows)
      overlaysById.get(Number(r.overlay_id))?.files.set(String(r.path), toFile(r));
    for (const r of viewers.rows) addViewer(overlaysById.get(Number(r.overlay_id))?.grants, r);
    const nextUsers = new Map<number, StoreUser>();
    for (const r of users.rows) {
      nextUsers.set(Number(r.id), {
        id: Number(r.id),
        displayName: String(r.displayName ?? ''),
        publicId: String(r.public_id),
        groups: (r.groups as string[] | null) ?? [],
      });
    }
    const nextKeys = new Map<string, { overlayId: number; userId: number }>();
    const nextKeyOf = new Map<string, string>();
    for (const r of keys.rows) {
      const grant = { overlayId: Number(r.overlay_id), userId: Number(r.user_id) };
      nextKeys.set(String(r.key), grant);
      nextKeyOf.set(`${grant.overlayId}:${grant.userId}`, String(r.key));
    }
    this.stylesById = stylesById;
    this.overlaysById = overlaysById;
    this.users = nextUsers;
    this.keys = nextKeys;
    this.keyOf = nextKeyOf;
    this.index();
    this.loaded = true;
  }

  list(): OverlayRecord[] {
    return [...this.overlaysById.values()]
      .map((b) => b.meta)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(path: string): OverlayBundle | undefined {
    return this.overlayByPath.get(path);
  }

  require(path: string): OverlayBundle {
    const b = this.overlayByPath.get(path);
    if (!b) throw notFound('overlay', path);
    return b;
  }

  listStyles(): StyleRecord[] {
    return [...this.stylesById.values()]
      .map((s) => s.meta)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  getStyle(path: string | null | undefined): StyleBundle | undefined {
    return path ? this.styleByPath.get(path) : undefined;
  }

  requireStyle(path: string): StyleBundle {
    const s = this.styleByPath.get(path);
    if (!s) throw notFound('style', path);
    return s;
  }

  /** Overlays with this style attached, by name. */
  overlaysUsing(stylePath: string): OverlayRecord[] {
    return this.list().filter((m) => m.stylePath === stylePath);
  }

  /** Who owns and views an overlay. */
  grantsOf(path: string): Grants {
    return this.require(path).grants;
  }

  /** Who owns and views a style. */
  styleGrantsOf(path: string): Grants {
    return this.requireStyle(path).grants;
  }

  // ── Users ─────────────────────────────────────────────────────────────────

  /** A user as items name their owner; undefined for a user the store does not know. */
  userOf(userId: number): StoreUser | undefined {
    return this.users.get(userId);
  }

  /** Remembers a user as signed in now: their public id, name and groups snapshot (at sign-in, on a groups change). */
  noteUser(user: StoreUser): void {
    const known = this.users.get(user.id);
    if (
      known &&
      known.displayName === user.displayName &&
      known.groups.length === user.groups.length &&
      known.groups.every((g) => user.groups.includes(g))
    ) {
      return;
    }
    this.users.set(user.id, { ...user, groups: [...user.groups] });
  }

  /**
   * A user's shown name changed (Docs/Specs/preferences.md §1): the cached owner and viewer names follow, so sharing
   * dialogs and owner labels show it without a reload. The database already holds it.
   */
  renameUser(userId: number, name: string): void {
    const known = this.users.get(userId);
    if (known) this.users.set(userId, { ...known, displayName: name });
    for (const item of [...this.overlaysById.values(), ...this.stylesById.values()]) {
      if (item.grants.ownerId === userId) item.grants.ownerName = name;
      for (const viewer of item.grants.viewers.users)
        if (viewer.id === userId) viewer.displayName = name;
    }
  }

  /** A user as access sees them, by id and groups snapshot; undefined for a user the store does not know. */
  callerOf(userId: number): Caller | undefined {
    const user = this.users.get(userId);
    return user ? { id: user.id, groups: user.groups } : undefined;
  }

  // ── OBS URL keys ──────────────────────────────────────────────────────────

  /** The user's key to the overlay's OBS URL, made on first use and the same after (Docs/Specs/overlay-public-urls.md). */
  async ensureKey(path: string, userId: number): Promise<string> {
    this.assertReady();
    const b = this.require(path);
    const cached = this.keyOf.get(`${b.meta.id}:${userId}`);
    if (cached) return cached;
    const key = await tx(this.pool, async (c) => {
      const inserted = await c.query(
        `INSERT INTO overlay_keys (overlay_id, user_id, key) VALUES ($1, $2, $3)
           ON CONFLICT (overlay_id, user_id) DO NOTHING RETURNING key`,
        [b.meta.id, userId, newKey()],
      );
      if (inserted.rows.length) return String(inserted.rows[0].key);
      // Another request made it in between.
      const existing = await c.query(
        'SELECT key FROM overlay_keys WHERE overlay_id = $1 AND user_id = $2',
        [b.meta.id, userId],
      );
      return String(existing.rows[0].key);
    });
    this.rememberKey(b.meta.id, userId, key);
    return key;
  }

  /** Replaces the user's key: their old OBS URL stops working at once. */
  async resetKey(path: string, userId: number): Promise<string> {
    this.assertReady();
    const b = this.require(path);
    const r = await query(
      this.pool,
      `INSERT INTO overlay_keys (overlay_id, user_id, key) VALUES ($1, $2, $3)
         ON CONFLICT (overlay_id, user_id) DO UPDATE SET key = EXCLUDED.key, created_at = now() RETURNING key`,
      [b.meta.id, userId, newKey()],
    );
    const key = String(r.rows[0].key);
    this.rememberKey(b.meta.id, userId, key);
    return key;
  }

  /**
   * The overlay an OBS URL may serve: the one at `path`, when `key` is a key to it and its user still has access
   * (owner, viewer by user, or by their groups snapshot). Null otherwise, whichever check failed. Memory only.
   */
  serve(path: string, key: string): OverlayBundle | null {
    const b = this.overlayByPath.get(path);
    const grant = this.keys.get(key);
    if (!b || !grant || grant.overlayId !== b.meta.id) return null;
    const caller = this.callerOf(grant.userId);
    return caller && accessOf(caller, b.grants) ? b : null;
  }

  /** The user an OBS URL key belongs to (Docs/Specs/concurrent-sessions.md §3): the session it shows is theirs. */
  keyHolder(key: string): number | null {
    return this.keys.get(key)?.userId ?? null;
  }

  private rememberKey(overlayId: number, userId: number, key: string): void {
    const old = this.keyOf.get(`${overlayId}:${userId}`);
    if (old) this.keys.delete(old);
    this.keys.set(key, { overlayId, userId });
    this.keyOf.set(`${overlayId}:${userId}`, key);
  }

  private forgetKeys(overlayId: number): void {
    for (const [key, grant] of this.keys) {
      if (grant.overlayId !== overlayId) continue;
      this.keys.delete(key);
      this.keyOf.delete(`${overlayId}:${grant.userId}`);
    }
  }

  // ── Ownership ─────────────────────────────────────────────────────────────

  /** Replace who may view an overlay or style. Every user id must exist. */
  async setViewers(kind: Kind, path: string, set: ViewerSet): Promise<Grants> {
    this.assertReady();
    const item = kind === 'overlay' ? this.require(path) : this.requireStyle(path);
    const { table, item: column } = VIEWER_TABLES[kind];
    const userIds = [...new Set(set.userIds)];
    const groups = [...new Set(set.groups)];
    const users = await tx(this.pool, async (c) => {
      const found = userIds.length
        ? (
            await c.query(
              'SELECT id, COALESCE(chosen_name, "displayName") AS "displayName" FROM users WHERE id = ANY($1::int[])',
              [userIds],
            )
          ).rows
        : [];
      const names = new Map(found.map((r) => [Number(r.id), String(r.displayName)]));
      const missing = userIds.filter((id) => !names.has(id));
      if (missing.length)
        throw new OverlayError('invalid', `No user with id ${missing.join(', ')}`);
      await c.query(`DELETE FROM ${table} WHERE ${column} = $1`, [item.meta.id]);
      for (const id of userIds) {
        await c.query(`INSERT INTO ${table} (${column}, user_id) VALUES ($1, $2)`, [
          item.meta.id,
          id,
        ]);
      }
      for (const group of groups) {
        await c.query(`INSERT INTO ${table} (${column}, group_name) VALUES ($1, $2)`, [
          item.meta.id,
          group,
        ]);
      }
      return userIds.map((id) => ({ id, displayName: names.get(id) ?? '' }));
    });
    item.grants.viewers = { users, groups };
    return item.grants;
  }

  /**
   * Give every unowned overlay and style to this user; the first sign-in after ownership landed claims what existed
   * before it. A slug the user already has gets a `-2`, `-3` … suffix. Does nothing while the store has not loaded.
   * Resolves to the number claimed.
   */
  async claim(user: OwnerRef): Promise<number> {
    if (!this.loaded) return 0;
    this.noteUser({ ...user, groups: this.users.get(user.id)?.groups ?? [] });
    const plan = <T extends OverlayBundle | StyleBundle>(items: Iterable<T>) => {
      const all = [...items];
      const taken = new Set(
        all.filter((i) => i.grants.ownerId === user.id).map((i) => i.meta.slug),
      );
      return all
        .filter((i) => i.grants.ownerId === null)
        .map((item) => {
          const slug = freeSlug(item.meta.slug, taken);
          taken.add(slug);
          return { item, slug };
        });
    };
    const overlays = plan(this.overlaysById.values());
    const styles = plan(this.stylesById.values());
    if (!overlays.length && !styles.length) return 0;
    const claimed = await tx(this.pool, async (c) => {
      const done: { item: OverlayBundle | StyleBundle; slug: string }[] = [];
      for (const [table, items] of [
        ['overlays', overlays],
        ['overlay_styles', styles],
      ] as const) {
        for (const { item, slug } of items) {
          const r = await c.query(
            `UPDATE ${table} SET owner_id = $1, slug = $2 WHERE id = $3 AND owner_id IS NULL RETURNING id`,
            [user.id, slug, item.meta.id],
          );
          if (r.rows.length) done.push({ item, slug });
        }
      }
      return done;
    });
    for (const { item, slug } of claimed) {
      item.meta.slug = slug;
      item.grants.ownerId = user.id;
      item.grants.ownerName = user.displayName;
    }
    this.index();
    return claimed.length;
  }

  // ── Overlay writes ────────────────────────────────────────────────────────

  async create(input: {
    slug: string;
    name: string;
    width?: number | null;
    height?: number | null;
    files?: Array<{ path: string; content: Buffer }>;
    owner?: OwnerRef | null;
  }): Promise<OverlayRecord> {
    this.assertReady();
    validateSlug(input.slug);
    const owner = input.owner ?? null;
    if (owner && this.ownsSlug(this.overlaysById.values(), owner.id, input.slug)) {
      throw new OverlayError('exists', `You already have an overlay with slug "${input.slug}"`);
    }
    if (this.overlaysById.size >= LIMITS.overlays) {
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
          owner?.id ?? null,
        ],
      );
      const meta = toMeta(o.rows[0]);
      const rows: OverlayFile[] = [];
      for (const f of prepared) {
        rows.push(
          await insertFile(c, OVERLAY_FILES, meta.id, f.path, f.content, f.kind.contentType),
        );
      }
      return { meta, rows };
    });
    if (owner) this.noteUser({ ...owner, groups: this.users.get(owner.id)?.groups ?? [] });
    this.overlaysById.set(meta.id, {
      meta,
      files: new Map(rows.map((r) => [r.path, r])),
      grants: ownerOf(owner),
      styleId: null,
    });
    this.index();
    this.emit(meta.path);
    return meta;
  }

  /** Copy an overlay; the copy belongs to `owner` and has no viewers. */
  async duplicate(
    path: string,
    newSlug: string,
    newName: string,
    owner: OwnerRef | null = null,
  ): Promise<OverlayRecord> {
    const src = this.require(path);
    const meta = await this.create({
      slug: newSlug,
      name: newName,
      owner,
      width: src.meta.width,
      height: src.meta.height,
      files: [...src.files.values()].map((f) => ({ path: f.path, content: f.content })),
    });
    return this.updateSettings(meta.path, {
      pollMs: src.meta.pollMs,
      live: src.meta.live,
      stylePath: src.meta.stylePath,
    });
  }

  async updateSettings(path: string, patch: SettingsPatch): Promise<OverlayRecord> {
    this.assertReady();
    const b = this.require(path);
    const next = { ...b.meta, ...patch };
    if (patch.slug !== undefined && patch.slug !== b.meta.slug) {
      validateSlug(patch.slug);
      if (
        b.grants.ownerId !== null &&
        this.ownsSlug(this.overlaysById.values(), b.grants.ownerId, patch.slug)
      ) {
        throw new OverlayError('exists', `You already have an overlay with slug "${patch.slug}"`);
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
    const style = next.stylePath === null ? null : this.styleByPath.get(next.stylePath);
    if (style === undefined) {
      throw new OverlayError('invalid', `Style "${next.stylePath}" does not exist`);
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
    b.meta = toMeta(r.rows[0]);
    b.styleId = style?.meta.id ?? null;
    this.index();
    this.emit(path);
    if (b.meta.path !== path) this.emit(b.meta.path);
    return b.meta;
  }

  async delete(path: string): Promise<void> {
    this.assertReady();
    const b = this.require(path);
    await query(this.pool, 'DELETE FROM overlays WHERE id = $1', [b.meta.id]);
    this.overlaysById.delete(b.meta.id);
    this.forgetKeys(b.meta.id);
    this.index();
    this.emit(path);
  }

  /**
   * Create or overwrite a file. `expectedEtag`: the etag the editor last saw
   * (null = the file must not exist yet; undefined = skip the check). A
   * mismatch is a `conflict`: someone else saved in between.
   */
  saveFile(
    path: string,
    file: string,
    content: Buffer,
    expectedEtag?: string | null,
    by: Writer = 'person',
  ): Promise<OverlayFile> {
    return this.saveIn(this.overlayTarget(path), file, content, expectedEtag, by);
  }

  renameFile(path: string, from: string, to: string): Promise<void> {
    return this.renameIn(this.overlayTarget(path), from, to);
  }

  deleteFile(path: string, file: string): Promise<void> {
    return this.deleteIn(this.overlayTarget(path), file);
  }

  // ── Style writes ──────────────────────────────────────────────────────────

  async createStyle(input: {
    slug: string;
    name: string;
    files?: Array<{ path: string; content: Buffer }>;
    owner?: OwnerRef | null;
  }): Promise<StyleRecord> {
    this.assertReady();
    validateSlug(input.slug);
    const owner = input.owner ?? null;
    if (owner && this.ownsSlug(this.stylesById.values(), owner.id, input.slug)) {
      throw new OverlayError('exists', `You already have a style with slug "${input.slug}"`);
    }
    if (this.stylesById.size >= LIMITS.styles) {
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
        [input.slug, input.name.trim() || input.slug, owner?.id ?? null],
      );
      const meta = toStyleMeta(s.rows[0]);
      const rows: OverlayFile[] = [];
      for (const f of prepared) {
        rows.push(await insertFile(c, STYLE_FILES, meta.id, f.path, f.content, f.kind.contentType));
      }
      return { meta, rows };
    });
    if (owner) this.noteUser({ ...owner, groups: this.users.get(owner.id)?.groups ?? [] });
    this.stylesById.set(meta.id, {
      meta,
      files: new Map(rows.map((r) => [r.path, r])),
      grants: ownerOf(owner),
    });
    this.index();
    return meta;
  }

  /** Copy a style; the copy belongs to `owner` and has no viewers. */
  duplicateStyle(
    path: string,
    newSlug: string,
    newName: string,
    owner: OwnerRef | null = null,
  ): Promise<StyleRecord> {
    const src = this.requireStyle(path);
    return this.createStyle({
      slug: newSlug,
      name: newName,
      owner,
      files: [...src.files.values()].map((f) => ({ path: f.path, content: f.content })),
    });
  }

  /** Rename a style or change its slug; attached overlays follow (they link by id). */
  async updateStyle(path: string, patch: StylePatch): Promise<StyleRecord> {
    this.assertReady();
    const s = this.requireStyle(path);
    const next = { ...s.meta, ...patch };
    if (patch.slug !== undefined && patch.slug !== s.meta.slug) {
      validateSlug(patch.slug);
      if (
        s.grants.ownerId !== null &&
        this.ownsSlug(this.stylesById.values(), s.grants.ownerId, patch.slug)
      ) {
        throw new OverlayError('exists', `You already have a style with slug "${patch.slug}"`);
      }
    }
    const r = await query(
      this.pool,
      `UPDATE overlay_styles SET slug = $2, name = $3, updated_at = now() WHERE id = $1 RETURNING *`,
      [s.meta.id, next.slug, next.name.trim() || next.slug],
    );
    s.meta = toStyleMeta(r.rows[0]);
    this.index();
    for (const m of this.overlaysUsing(s.meta.path)) this.emit(m.path);
    return s.meta;
  }

  /**
   * Delete a style no overlay uses. A refusal names the overlays `canSee` allows and counts the rest, so it never
   * reveals an overlay the caller has no access to.
   */
  async deleteStyle(
    path: string,
    canSee: (overlay: OverlayBundle) => boolean = () => true,
  ): Promise<void> {
    this.assertReady();
    const s = this.requireStyle(path);
    const users = [...this.overlaysById.values()]
      .filter((b) => b.styleId === s.meta.id)
      .sort((a, b) => a.meta.name.localeCompare(b.meta.name));
    if (users.length) {
      const named = users.filter(canSee).map((b) => b.meta.name);
      const hidden = users.length - named.length;
      const others = `${hidden} other overlay${hidden === 1 ? '' : 's'}`;
      const list =
        hidden === 0
          ? named.join(', ')
          : named.length
            ? `${named.join(', ')} and ${others}`
            : others;
      throw new OverlayError(
        'in_use',
        `Style "${s.meta.name}" is used by ${list}. Detach it from those overlays first.`,
      );
    }
    await query(this.pool, 'DELETE FROM overlay_styles WHERE id = $1', [s.meta.id]);
    this.stylesById.delete(s.meta.id);
    this.index();
  }

  saveStyleFile(
    path: string,
    file: string,
    content: Buffer,
    expectedEtag?: string | null,
    by: Writer = 'person',
  ): Promise<OverlayFile> {
    return this.saveIn(this.styleTarget(path), file, content, expectedEtag, by);
  }

  renameStyleFile(path: string, from: string, to: string): Promise<void> {
    return this.renameIn(this.styleTarget(path), from, to);
  }

  deleteStyleFile(path: string, file: string): Promise<void> {
    return this.deleteIn(this.styleTarget(path), file);
  }

  // ── Agent changes ─────────────────────────────────────────────────────────

  /** The files an agent changed that can still be put back (Docs/Specs/mcp-server.md, Saves and restore). */
  async agentChanges(kind: Kind, path: string): Promise<AgentChange[]> {
    const t = kind === 'overlay' ? this.overlayTarget(path) : this.styleTarget(path);
    const r = await query(
      this.pool,
      `SELECT path, content IS NULL AS created, created_at FROM ${t.rows.backups}
       WHERE ${t.rows.owner} = $1 ORDER BY path`,
      [t.id],
    );
    return r.rows.map((row) => ({
      path: String(row.path),
      created: Boolean(row.created),
      at: new Date(row.created_at as string).toISOString(),
    }));
  }

  /** Puts back what a person last saved, for one file or all of them. A file the agent created is removed. */
  async restore(kind: Kind, path: string, file?: string): Promise<string[]> {
    const t = kind === 'overlay' ? this.overlayTarget(path) : this.styleTarget(path);
    const restored = await tx(this.pool, async (c) => {
      const found = await c.query(
        `SELECT path, content FROM ${t.rows.backups}
         WHERE ${t.rows.owner} = $1 AND ($2::text IS NULL OR path = $2) FOR UPDATE`,
        [t.id, file ?? null],
      );
      const done: { path: string; file: OverlayFile | null }[] = [];
      for (const row of found.rows) {
        const name = String(row.path);
        if (row.content === null) {
          await c.query(`DELETE FROM ${t.rows.table} WHERE ${t.rows.owner} = $1 AND path = $2`, [
            t.id,
            name,
          ]);
          done.push({ path: name, file: null });
        } else {
          const content = row.content as Buffer;
          const type = validateFile(name, content, t.kinds).contentType;
          done.push({ path: name, file: await insertFile(c, t.rows, t.id, name, content, type) });
        }
      }
      if (done.length) {
        const paths = done.map((d) => d.path);
        await dropBackups(c, t.rows, t.id, paths);
        await c.query(`UPDATE ${t.ownerTable} SET updated_at = now() WHERE id = $1`, [t.id]);
      }
      return done;
    });
    if (file !== undefined && !restored.length) {
      throw new OverlayError('not_found', `There is nothing to restore for "${file}"`);
    }
    for (const r of restored) {
      if (r.file) t.files.set(r.path, r.file);
      else t.files.delete(r.path);
    }
    if (restored.length) {
      t.touch(Date.now());
      t.changed();
    }
    return restored.map((r) => r.path);
  }

  // ── Shared file operations ────────────────────────────────────────────────

  private overlayTarget(path: string): FileTarget {
    this.assertReady();
    const b = this.require(path);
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
      changed: () => this.emit(b.meta.path),
    };
  }

  private styleTarget(path: string): FileTarget {
    this.assertReady();
    const s = this.requireStyle(path);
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
        for (const m of this.overlaysUsing(s.meta.path)) this.emit(m.path);
      },
    };
  }

  private async saveIn(
    t: FileTarget,
    path: string,
    content: Buffer,
    expectedEtag: string | null | undefined,
    by: Writer,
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
      if (by === 'agent') await keepBackup(c, t.rows, t.id, path);
      else await dropBackups(c, t.rows, t.id, [path]);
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
    await tx(this.pool, async (c) => {
      await c.query(
        `UPDATE ${t.rows.table} SET path = $3 WHERE ${t.rows.owner} = $1 AND path = $2`,
        [t.id, from, to],
      );
      await dropBackups(c, t.rows, t.id, [from, to]);
    });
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
    await tx(this.pool, async (c) => {
      await c.query(`DELETE FROM ${t.rows.table} WHERE ${t.rows.owner} = $1 AND path = $2`, [
        t.id,
        path,
      ]);
      await dropBackups(c, t.rows, t.id, [path]);
    });
    t.files.delete(path);
    t.changed();
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** Rebuilds every item's path, each overlay's `stylePath`, and the path maps. */
  private index(): void {
    const publicIdOf = (ownerId: number | null) =>
      ownerId === null ? null : (this.users.get(ownerId)?.publicId ?? null);
    const styleByPath = new Map<string, StyleBundle>();
    for (const s of this.stylesById.values()) {
      s.grants.ownerPublicId = publicIdOf(s.grants.ownerId);
      s.meta.path = pathOf(s.grants.ownerPublicId, s.meta.slug, s.meta.id);
      styleByPath.set(s.meta.path, s);
    }
    const overlayByPath = new Map<string, OverlayBundle>();
    for (const b of this.overlaysById.values()) {
      b.grants.ownerPublicId = publicIdOf(b.grants.ownerId);
      b.meta.path = pathOf(b.grants.ownerPublicId, b.meta.slug, b.meta.id);
      b.meta.stylePath =
        b.styleId === null ? null : (this.stylesById.get(b.styleId)?.meta.path ?? null);
      overlayByPath.set(b.meta.path, b);
    }
    this.styleByPath = styleByPath;
    this.overlayByPath = overlayByPath;
  }

  /** True when the owner already has an item with this slug. */
  private ownsSlug(
    items: Iterable<OverlayBundle | StyleBundle>,
    ownerId: number,
    slug: string,
  ): boolean {
    for (const item of items)
      if (item.grants.ownerId === ownerId && item.meta.slug === slug) return true;
    return false;
  }

  private assertReady(): void {
    if (!this.loaded) {
      throw new OverlayError(
        'unavailable',
        'Overlay storage is not available (PostgreSQL not loaded yet)',
      );
    }
  }

  private emit(path: string): void {
    for (const l of this.listeners) l(path);
  }
}
