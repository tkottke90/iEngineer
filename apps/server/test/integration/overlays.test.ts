/**
 * The overlay store against real PostgreSQL, ported from apps/hub-server/tests/integration/overlays.test.ts: starter
 * files, etag-guarded saves, renames and deletes, settings and duplicates, serving from memory with the database gone,
 * shared styles, ownership and sharing, and the first-run seed (through OverlayService).
 *
 * It drops every contract table and Prisma's migration record (the `prisma` schema) before and after, so it needs a DISPOSABLE database:
 * DATABASE_TEST_URL must name a database whose name ends in `_test`, and the test throws before connecting when it
 * does not. It is skipped when DATABASE_TEST_URL is unset. The tables come from the Prisma migrations, applied as in
 * test/integration/persistence.test.ts.
 *
 *   DATABASE_TEST_URL=postgresql://user:password@localhost:5432/iracing_engineer_test \
 *     npx mocha test/integration/overlays.test.ts
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from 'chai';
import pg from 'pg';
import type { Pool } from 'pg';
import type { NamespacedLogger } from '@tkottke90/logger';
import contractJson from '../../src/prisma/contract.json' with { type: 'json' };
import { OverlayStore } from '../../src/entities/overlays/store.js';
import { OverlayError } from '../../src/entities/overlays/files.js';
import { OverlayService } from '../../src/entities/overlays/overlay-service.js';
import { loadDriverTagSeed } from '../../src/entities/overlays/static-assets.js';
import { TestTypes } from '../helpers/test-types.js';
import { publicIdOf } from '../../src/entities/public-id.js';

const DATABASE_URL = process.env.DATABASE_TEST_URL;
const SERVER_ROOT = path.resolve(import.meta.dirname, '..', '..');
const ALL_TABLES = Object.keys(contractJson.roots).join(', ');
const silent = { info() {}, warn() {}, error() {}, debug() {} } as unknown as NamespacedLogger;

function databaseName(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

async function dropAll(pool: pg.Pool): Promise<void> {
  await pool.query(`DROP TABLE IF EXISTS ${ALL_TABLES} CASCADE`);
  // Prisma's migration record: `prisma` since 8.0.0-rc.43, `prisma_contract` before. Left behind, the next migrate
  // thinks the dropped tables still exist and applies nothing.
  await pool.query('DROP SCHEMA IF EXISTS prisma, prisma_contract CASCADE');
}

function migrate(url: string): void {
  execFileSync('npx', ['prisma', 'db', 'migrate', '--db', url, '--no-advance-ref', '--yes'], {
    cwd: SERVER_ROOT,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
}

async function rejects(p: Promise<unknown>, code: string): Promise<OverlayError> {
  try {
    await p;
  } catch (err) {
    expect(err).to.be.instanceOf(OverlayError);
    expect((err as OverlayError).code).to.equal(code);
    return err as OverlayError;
  }
  return expect.fail(`expected ${code}`);
}

describe('OverlayStore (PostgreSQL)', function () {
  this.timeout(60_000);
  let pool: pg.Pool;
  let store: OverlayStore;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    const name = databaseName(DATABASE_URL);
    if (!name.endsWith('_test')) {
      throw new Error(
        `DATABASE_TEST_URL must name a database ending in _test (got "${name}"): this test drops every table`,
      );
    }
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await dropAll(pool);
    migrate(DATABASE_URL);
  });

  after(async () => {
    if (pool) await dropAll(pool);
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM overlays');
    await pool.query('DELETE FROM overlay_styles');
    store = new OverlayStore(pool);
    await store.load();
  });

  it(`creates an overlay with starter files and lists it ${TestTypes.EXTERNAL}`, async () => {
    const meta = await store.create({ slug: 'tag', name: 'Tag', width: 640, height: 120 });
    expect(meta).to.include({
      slug: 'tag',
      name: 'Tag',
      width: 640,
      height: 120,
      pollMs: 1000,
      live: true,
    });
    expect([...store.require('tag').files.keys()].sort()).to.deep.equal(['index.njk', 'style.css']);
    expect(store.list().map((m) => m.slug)).to.deep.equal(['tag']);
    await rejects(store.create({ slug: 'tag', name: 'Again' }), 'exists');
    await rejects(store.create({ slug: '_bad', name: 'x' }), 'invalid');
  });

  it(`saves files with an etag guard against lost updates ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ slug: 'tag', name: 'Tag' });
    const css = store.require('tag').files.get('style.css')!;
    const saved = await store.saveFile('tag', 'style.css', Buffer.from('b{color:red}'), css.etag);
    expect(saved.etag).to.not.equal(css.etag);
    // A second editor still holding the old etag is refused.
    await rejects(store.saveFile('tag', 'style.css', Buffer.from('b{}'), css.etag), 'conflict');
    // New file: expectedEtag null means "must not exist yet".
    await store.saveFile('tag', 'img/logo.svg', Buffer.from('<svg/>'), null);
    await rejects(store.saveFile('tag', 'img/logo.svg', Buffer.from('<svg/>'), null), 'conflict');
    // Binary content is stored byte-for-byte.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]);
    await store.saveFile('tag', 'a.png', png);
    const reloaded = new OverlayStore(pool);
    await reloaded.load();
    expect(reloaded.require('tag').files.get('a.png')!.content.equals(png)).to.equal(true);
    expect(reloaded.require('tag').files.get('style.css')!.content.toString()).to.equal(
      'b{color:red}',
    );
  });

  it(`renames and deletes files but protects the entry template ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ slug: 'tag', name: 'Tag' });
    await store.renameFile('tag', 'style.css', 'css/main.css');
    expect(store.require('tag').files.has('css/main.css')).to.equal(true);
    await rejects(store.renameFile('tag', 'index.njk', 'other.njk'), 'invalid');
    await rejects(store.deleteFile('tag', 'index.njk'), 'invalid');
    await store.deleteFile('tag', 'css/main.css');
    expect([...store.require('tag').files.keys()]).to.deep.equal(['index.njk']);
  });

  it(`updates settings (including slug), duplicates and deletes overlays ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ slug: 'tag', name: 'Tag' });
    const changed: string[] = [];
    store.onChange((s) => changed.push(s));
    const meta = await store.updateSettings('tag', {
      slug: 'driver',
      name: 'Driver',
      pollMs: 500,
      live: false,
    });
    expect(meta).to.include({ slug: 'driver', name: 'Driver', pollMs: 500, live: false });
    expect(store.get('tag')).to.equal(undefined);
    expect(changed).to.include.members(['tag', 'driver']);
    await rejects(store.updateSettings('driver', { pollMs: 100 }), 'invalid');

    const copy = await store.duplicate('driver', 'driver-2', 'Driver copy');
    expect(copy).to.include({ pollMs: 500, live: false });
    expect([...store.require('driver-2').files.keys()].sort()).to.deep.equal([
      'index.njk',
      'style.css',
    ]);

    await store.delete('driver');
    const reloaded = new OverlayStore(pool);
    await reloaded.load();
    expect(reloaded.list().map((m) => m.slug)).to.deep.equal(['driver-2']);
  });

  it(`keeps serving from memory when PostgreSQL is gone, and refuses writes ${TestTypes.EXTERNAL}`, async () => {
    const own = new pg.Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 500 });
    own.on('error', () => {});
    const s = new OverlayStore(own);
    await s.load();
    await s.createStyle({ slug: 'theme', name: 'Theme' });
    await s.create({ slug: 'cached', name: 'Cached' });
    await s.updateSettings('cached', { styleSlug: 'theme' });
    await own.end();
    expect(s.require('cached').files.get('index.njk')).to.not.equal(undefined);
    expect(s.getStyle(s.require('cached').meta.styleSlug)?.files.has('style.css')).to.equal(true);
    await rejects(s.saveFile('cached', 'style.css', Buffer.from('x{}')), 'unavailable');
    await rejects(s.saveStyleFile('theme', 'style.css', Buffer.from('x{}')), 'unavailable');
  });

  describe('styles', () => {
    it(`creates a style with style.css, guards saves and limits file types ${TestTypes.EXTERNAL}`, async () => {
      const meta = await store.createStyle({ slug: 'team', name: 'Team' });
      expect(meta).to.include({ slug: 'team', name: 'Team' });
      expect(store.listStyles().map((s) => s.slug)).to.deep.equal(['team']);
      await rejects(store.createStyle({ slug: 'team', name: 'Again' }), 'exists');

      const css = store.requireStyle('team').files.get('style.css')!;
      await store.saveStyleFile('team', 'style.css', Buffer.from('b{}'), css.etag);
      await rejects(
        store.saveStyleFile('team', 'style.css', Buffer.from('i{}'), css.etag),
        'conflict',
      );
      await store.saveStyleFile('team', 'fonts/brand.woff2', Buffer.from('wOF2rest'), null);
      for (const bad of ['app.js', 'part.njk']) {
        await rejects(store.saveStyleFile('team', bad, Buffer.from('x')), 'invalid');
      }

      await rejects(store.renameStyleFile('team', 'style.css', 'main.css'), 'invalid');
      await rejects(store.deleteStyleFile('team', 'style.css'), 'invalid');
      await store.renameStyleFile('team', 'fonts/brand.woff2', 'brand.woff2');
      await store.deleteStyleFile('team', 'brand.woff2');
      expect([...store.requireStyle('team').files.keys()]).to.deep.equal(['style.css']);

      const copy = await store.duplicateStyle('team', 'team-2', 'Team copy');
      expect(copy.slug).to.equal('team-2');
      expect(store.requireStyle('team-2').files.get('style.css')!.content.toString()).to.equal(
        'b{}',
      );
    });

    it(`attaches and detaches, follows renames and survives a reload ${TestTypes.EXTERNAL}`, async () => {
      await store.createStyle({ slug: 'team', name: 'Team' });
      await store.create({ slug: 'tag', name: 'Tag' });
      const changed: string[] = [];
      store.onChange((s) => changed.push(s));

      await rejects(store.updateSettings('tag', { styleSlug: 'nope' }), 'invalid');
      expect((await store.updateSettings('tag', { styleSlug: 'team' })).styleSlug).to.equal('team');
      expect(store.overlaysUsing('team').map((m) => m.slug)).to.deep.equal(['tag']);

      // Saving a style file notifies the overlays that use it.
      changed.length = 0;
      await store.saveStyleFile('team', 'style.css', Buffer.from('i{}'));
      expect(changed).to.deep.equal(['tag']);

      await store.updateStyle('team', { slug: 'crew', name: 'Crew' });
      expect(store.require('tag').meta.styleSlug).to.equal('crew');

      const copy = await store.duplicate('tag', 'tag-2', 'Tag copy');
      expect(copy.styleSlug).to.equal('crew');

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.require('tag').meta.styleSlug).to.equal('crew');
      expect(reloaded.requireStyle('crew').files.get('style.css')!.content.toString()).to.equal(
        'i{}',
      );

      expect((await store.updateSettings('tag', { styleSlug: null })).styleSlug).to.equal(null);
    });

    it(`refuses to delete a style in use, naming the overlays ${TestTypes.EXTERNAL}`, async () => {
      await store.createStyle({ slug: 'team', name: 'Team' });
      await store.create({ slug: 'tag', name: 'Driver tag' });
      await store.create({ slug: 'board', name: 'Leaderboard' });
      await store.updateSettings('tag', { styleSlug: 'team' });
      await store.updateSettings('board', { styleSlug: 'team' });

      const err = await rejects(store.deleteStyle('team'), 'in_use');
      expect(err.message).to.contain('Driver tag').and.contain('Leaderboard');

      // A stale cache that misses the attachment still hits the foreign key.
      const stale = new OverlayStore(pool);
      await stale.load();
      await pool.query('UPDATE overlays SET style_id = NULL');
      await stale.load();
      await pool.query(
        `UPDATE overlays SET style_id = (SELECT id FROM overlay_styles WHERE slug = 'team')`,
      );
      await rejects(stale.deleteStyle('team'), 'in_use');

      await store.updateSettings('tag', { styleSlug: null });
      await store.updateSettings('board', { styleSlug: null });
      await store.deleteStyle('team');
      expect(store.listStyles()).to.deep.equal([]);
    });
  });

  describe('ownership', () => {
    const user = async (sub: string, name: string) =>
      (
        await pool.query('INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id', [
          sub,
          name,
          publicIdOf(sub),
        ])
      ).rows[0] as { id: number };

    beforeEach(async () => {
      await pool.query('DELETE FROM users');
    });

    it(`stores owners and viewers and reads them back with names ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'tag', name: 'Tag', owner: { id: ana.id, displayName: 'Ana' } });
      await store.createStyle({ slug: 'team', name: 'Team', owner: { id: ana.id, displayName: 'Ana' } });
      await store.setViewers('overlay', 'tag', { userIds: [ben.id], groups: ['crew'] });
      await store.setViewers('style', 'team', { userIds: [], groups: ['crew'] });

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.grantsOf('tag')).to.deep.equal({
        ownerId: ana.id,
        ownerName: 'Ana',
        viewers: { users: [{ id: ben.id, displayName: 'Ben' }], groups: ['crew'] },
      });
      expect(reloaded.styleGrantsOf('team').viewers).to.deep.equal({ users: [], groups: ['crew'] });
      await rejects(store.setViewers('overlay', 'tag', { userIds: [ben.id + 100], groups: [] }), 'invalid');
    });

    it(`refuses a viewer row naming both a user and a group, or neither ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const { id } = await store.create({ slug: 'tag', name: 'Tag' });

      for (const [userId, group] of [
        [ana.id, 'crew'],
        [null, null],
      ]) {
        const err = await pool
          .query('INSERT INTO overlay_viewers (overlay_id, user_id, group_name) VALUES ($1, $2, $3)', [id, userId, group])
          .catch((e: { code?: string }) => e);
        expect((err as { code?: string }).code).to.equal('23514');
      }
    });

    it(`unowns an overlay and drops its viewer rows when the user is deleted ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'tag', name: 'Tag', owner: { id: ana.id, displayName: 'Ana' } });
      await store.create({ slug: 'board', name: 'Board', owner: { id: ben.id, displayName: 'Ben' } });
      await store.setViewers('overlay', 'board', { userIds: [ana.id], groups: [] });

      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.grantsOf('tag').ownerId).to.equal(null);
      expect(reloaded.grantsOf('board').viewers.users).to.deep.equal([]);
    });

    it(`allows a slug once per owner ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      const insert = (owner: number) =>
        pool.query("INSERT INTO overlays (slug, name, owner_id) VALUES ('tag', 'Tag', $1)", [owner]);

      await insert(ana.id);
      await insert(ben.id);
      const err = await insert(ana.id).catch((e: { code?: string }) => e);

      expect((err as { code?: string }).code).to.equal('23505');
    });

    it(`keeps one key per user and overlay, dropped with either ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      const { id } = await store.create({ slug: 'tag', name: 'Tag', owner: { id: ana.id, displayName: 'Ana' } });
      const key = (userId: number, value: string) =>
        pool.query('INSERT INTO overlay_keys (overlay_id, user_id, key) VALUES ($1, $2, $3)', [id, userId, value]);

      await key(ana.id, 'a'.repeat(22));
      await key(ben.id, 'b'.repeat(22));
      const twice = await key(ana.id, 'c'.repeat(22)).catch((e: { code?: string }) => e);
      await pool.query('DELETE FROM users WHERE id = $1', [ben.id]);
      const afterUser = (await pool.query('SELECT user_id FROM overlay_keys')).rows.map((r) => r.user_id);
      await pool.query('DELETE FROM overlays WHERE id = $1', [id]);
      const afterOverlay = (await pool.query('SELECT count(*)::int AS n FROM overlay_keys')).rows[0].n;

      expect((twice as { code?: string }).code).to.equal('23505');
      expect(afterUser).to.deep.equal([ana.id]);
      expect(afterOverlay).to.equal(0);
    });

    it(`claims only unowned overlays and styles ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'old', name: 'Old' });
      await store.createStyle({ slug: 'team', name: 'Team' });
      await store.create({ slug: 'mine', name: 'Mine', owner: { id: ben.id, displayName: 'Ben' } });

      expect(await store.claim({ id: ana.id, displayName: 'Ana' })).to.equal(2);

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.grantsOf('old').ownerId).to.equal(ana.id);
      expect(reloaded.styleGrantsOf('team').ownerId).to.equal(ana.id);
      expect(reloaded.grantsOf('mine').ownerId).to.equal(ben.id);
    });
  });

  describe('first-run seed', () => {
    // The service's pool is the shared test pool; its end() must not close it.
    const service = () =>
      new OverlayService(
        DATABASE_URL!,
        silent,
        { inputs: () => ({}) as never, sessionKey: () => null, occupant: () => null, staticRoots: [] },
        () =>
          ({
            on() {},
            end: async () => {},
            query: (...args: unknown[]) => (pool.query as (...a: unknown[]) => Promise<unknown>)(...args),
            connect: () => pool.connect(),
          }) as unknown as Pool,
      );

    it(`seeds driver-tag once on an empty store ${TestTypes.EXTERNAL}`, async () => {
      const first = service();
      await first.start();
      await first.stop();
      const second = service();
      await second.start();
      await second.stop();

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.list().map((m) => m.slug)).to.deep.equal(['driver-tag']);
      expect(reloaded.require('driver-tag').files.get('index.njk')!.content.toString()).to.equal(
        loadDriverTagSeed(),
      );
    });
  });
});
