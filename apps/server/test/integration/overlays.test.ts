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

  /** The owner of the items the tests make, and the path of one of theirs. */
  let ME: { id: number; displayName: string; publicId: string };
  const P = (slug: string) => `${ME.publicId}/${slug}`;

  beforeEach(async () => {
    await pool.query('DELETE FROM overlays');
    await pool.query('DELETE FROM overlay_styles');
    await pool.query('DELETE FROM users');
    const publicId = publicIdOf('me');
    const { id } = (
      await pool.query(
        'INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id',
        ['me', 'Me', publicId],
      )
    ).rows[0] as { id: number };
    ME = { id, displayName: 'Me', publicId };
    store = new OverlayStore(pool);
    await store.load();
  });

  it(`creates an overlay with starter files and lists it ${TestTypes.EXTERNAL}`, async () => {
    const meta = await store.create({
      owner: ME,
      slug: 'tag',
      name: 'Tag',
      width: 640,
      height: 120,
    });
    expect(meta).to.include({
      slug: 'tag',
      name: 'Tag',
      width: 640,
      height: 120,
      pollMs: 1000,
      live: true,
    });
    expect([...store.require(P('tag')).files.keys()].sort()).to.deep.equal([
      'index.njk',
      'style.css',
    ]);
    expect(store.list().map((m) => m.slug)).to.deep.equal(['tag']);
    await rejects(store.create({ owner: ME, slug: 'tag', name: 'Again' }), 'exists');
    await rejects(store.create({ owner: ME, slug: '_bad', name: 'x' }), 'invalid');
  });

  it(`saves files with an etag guard against lost updates ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ owner: ME, slug: 'tag', name: 'Tag' });
    const css = store.require(P('tag')).files.get('style.css')!;
    const saved = await store.saveFile(
      P('tag'),
      'style.css',
      Buffer.from('b{color:red}'),
      css.etag,
    );
    expect(saved.etag).to.not.equal(css.etag);
    // A second editor still holding the old etag is refused.
    await rejects(store.saveFile(P('tag'), 'style.css', Buffer.from('b{}'), css.etag), 'conflict');
    // New file: expectedEtag null means "must not exist yet".
    await store.saveFile(P('tag'), 'img/logo.svg', Buffer.from('<svg/>'), null);
    await rejects(
      store.saveFile(P('tag'), 'img/logo.svg', Buffer.from('<svg/>'), null),
      'conflict',
    );
    // Binary content is stored byte-for-byte.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]);
    await store.saveFile(P('tag'), 'a.png', png);
    const reloaded = new OverlayStore(pool);
    await reloaded.load();
    expect(reloaded.require(P('tag')).files.get('a.png')!.content.equals(png)).to.equal(true);
    expect(reloaded.require(P('tag')).files.get('style.css')!.content.toString()).to.equal(
      'b{color:red}',
    );
  });

  it(`renames and deletes files but protects the entry template ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ owner: ME, slug: 'tag', name: 'Tag' });
    await store.renameFile(P('tag'), 'style.css', 'css/main.css');
    expect(store.require(P('tag')).files.has('css/main.css')).to.equal(true);
    await rejects(store.renameFile(P('tag'), 'index.njk', 'other.njk'), 'invalid');
    await rejects(store.deleteFile(P('tag'), 'index.njk'), 'invalid');
    await store.deleteFile(P('tag'), 'css/main.css');
    expect([...store.require(P('tag')).files.keys()]).to.deep.equal(['index.njk']);
  });

  it(`updates settings (including slug), duplicates and deletes overlays ${TestTypes.EXTERNAL}`, async () => {
    await store.create({ owner: ME, slug: 'tag', name: 'Tag' });
    const changed: string[] = [];
    store.onChange((s) => changed.push(s));
    const meta = await store.updateSettings(P('tag'), {
      slug: 'driver',
      name: 'Driver',
      pollMs: 500,
      live: false,
    });
    expect(meta).to.include({ slug: 'driver', name: 'Driver', pollMs: 500, live: false });
    expect(store.get(P('tag'))).to.equal(undefined);
    expect(changed).to.include.members([P('tag'), P('driver')]);
    await rejects(store.updateSettings(P('driver'), { pollMs: 100 }), 'invalid');

    const copy = await store.duplicate(P('driver'), 'driver-2', 'Driver copy', ME);
    expect(copy).to.include({ pollMs: 500, live: false });
    expect([...store.require(P('driver-2')).files.keys()].sort()).to.deep.equal([
      'index.njk',
      'style.css',
    ]);

    await store.delete(P('driver'));
    const reloaded = new OverlayStore(pool);
    await reloaded.load();
    expect(reloaded.list().map((m) => m.slug)).to.deep.equal(['driver-2']);
  });

  it(`keeps serving from memory when PostgreSQL is gone, and refuses writes ${TestTypes.EXTERNAL}`, async () => {
    const own = new pg.Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 500 });
    own.on('error', () => {});
    const s = new OverlayStore(own);
    await s.load();
    await s.createStyle({ owner: ME, slug: 'theme', name: 'Theme' });
    await s.create({ owner: ME, slug: 'cached', name: 'Cached' });
    await s.updateSettings(P('cached'), { stylePath: P('theme') });
    await own.end();
    expect(s.require(P('cached')).files.get('index.njk')).to.not.equal(undefined);
    expect(s.getStyle(s.require(P('cached')).meta.stylePath)?.files.has('style.css')).to.equal(
      true,
    );
    await rejects(s.saveFile(P('cached'), 'style.css', Buffer.from('x{}')), 'unavailable');
    await rejects(s.saveStyleFile(P('theme'), 'style.css', Buffer.from('x{}')), 'unavailable');
  });

  describe('styles', () => {
    it(`creates a style with style.css, guards saves and limits file types ${TestTypes.EXTERNAL}`, async () => {
      const meta = await store.createStyle({ owner: ME, slug: 'team', name: 'Team' });
      expect(meta).to.include({ slug: 'team', name: 'Team' });
      expect(store.listStyles().map((s) => s.slug)).to.deep.equal(['team']);
      await rejects(store.createStyle({ owner: ME, slug: 'team', name: 'Again' }), 'exists');

      const css = store.requireStyle(P('team')).files.get('style.css')!;
      await store.saveStyleFile(P('team'), 'style.css', Buffer.from('b{}'), css.etag);
      await rejects(
        store.saveStyleFile(P('team'), 'style.css', Buffer.from('i{}'), css.etag),
        'conflict',
      );
      await store.saveStyleFile(P('team'), 'fonts/brand.woff2', Buffer.from('wOF2rest'), null);
      for (const bad of ['app.js', 'part.njk']) {
        await rejects(store.saveStyleFile(P('team'), bad, Buffer.from('x')), 'invalid');
      }

      await rejects(store.renameStyleFile(P('team'), 'style.css', 'main.css'), 'invalid');
      await rejects(store.deleteStyleFile(P('team'), 'style.css'), 'invalid');
      await store.renameStyleFile(P('team'), 'fonts/brand.woff2', 'brand.woff2');
      await store.deleteStyleFile(P('team'), 'brand.woff2');
      expect([...store.requireStyle(P('team')).files.keys()]).to.deep.equal(['style.css']);

      const copy = await store.duplicateStyle(P('team'), 'team-2', 'Team copy', ME);
      expect(copy.slug).to.equal('team-2');
      expect(store.requireStyle(P('team-2')).files.get('style.css')!.content.toString()).to.equal(
        'b{}',
      );
    });

    it(`attaches and detaches, follows renames and survives a reload ${TestTypes.EXTERNAL}`, async () => {
      await store.createStyle({ owner: ME, slug: 'team', name: 'Team' });
      await store.create({ owner: ME, slug: 'tag', name: 'Tag' });
      const changed: string[] = [];
      store.onChange((s) => changed.push(s));

      await rejects(store.updateSettings(P('tag'), { stylePath: P('nope') }), 'invalid');
      expect((await store.updateSettings(P('tag'), { stylePath: P('team') })).stylePath).to.equal(
        P('team'),
      );
      expect(store.overlaysUsing(P('team')).map((m) => m.slug)).to.deep.equal(['tag']);

      // Saving a style file notifies the overlays that use it.
      changed.length = 0;
      await store.saveStyleFile(P('team'), 'style.css', Buffer.from('i{}'));
      expect(changed).to.deep.equal([P('tag')]);

      await store.updateStyle(P('team'), { slug: 'crew', name: 'Crew' });
      expect(store.require(P('tag')).meta.stylePath).to.equal(P('crew'));

      const copy = await store.duplicate(P('tag'), 'tag-2', 'Tag copy', ME);
      expect(copy.stylePath).to.equal(P('crew'));

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.require(P('tag')).meta.stylePath).to.equal(P('crew'));
      expect(reloaded.requireStyle(P('crew')).files.get('style.css')!.content.toString()).to.equal(
        'i{}',
      );

      expect((await store.updateSettings(P('tag'), { stylePath: null })).stylePath).to.equal(null);
    });

    it(`refuses to delete a style in use, naming the overlays ${TestTypes.EXTERNAL}`, async () => {
      await store.createStyle({ owner: ME, slug: 'team', name: 'Team' });
      await store.create({ owner: ME, slug: 'tag', name: 'Driver tag' });
      await store.create({ owner: ME, slug: 'board', name: 'Leaderboard' });
      await store.updateSettings(P('tag'), { stylePath: P('team') });
      await store.updateSettings(P('board'), { stylePath: P('team') });

      const err = await rejects(store.deleteStyle(P('team')), 'in_use');
      expect(err.message).to.contain('Driver tag').and.contain('Leaderboard');

      // A stale cache that misses the attachment still hits the foreign key.
      const stale = new OverlayStore(pool);
      await stale.load();
      await pool.query('UPDATE overlays SET style_id = NULL');
      await stale.load();
      await pool.query(
        `UPDATE overlays SET style_id = (SELECT id FROM overlay_styles WHERE slug = 'team')`,
      );
      await rejects(stale.deleteStyle(P('team')), 'in_use');

      await store.updateSettings(P('tag'), { stylePath: null });
      await store.updateSettings(P('board'), { stylePath: null });
      await store.deleteStyle(P('team'));
      expect(store.listStyles()).to.deep.equal([]);
    });
  });

  describe('ownership', () => {
    const user = async (sub: string, name: string) =>
      (
        await pool.query(
          'INSERT INTO users (sub, "displayName", public_id) VALUES ($1, $2, $3) RETURNING id',
          [sub, name, publicIdOf(sub)],
        )
      ).rows[0] as { id: number };

    const owner = (u: { id: number }, sub: string, name: string) => ({
      id: u.id,
      displayName: name,
      publicId: publicIdOf(sub),
    });
    const at = (sub: string, slug: string) => `${publicIdOf(sub)}/${slug}`;

    it(`stores owners and viewers and reads them back with names ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'tag', name: 'Tag', owner: owner(ana, 'ana', 'Ana') });
      await store.createStyle({ slug: 'team', name: 'Team', owner: owner(ana, 'ana', 'Ana') });
      await store.setViewers('overlay', at('ana', 'tag'), { userIds: [ben.id], groups: ['crew'] });
      await store.setViewers('style', at('ana', 'team'), { userIds: [], groups: ['crew'] });

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.grantsOf(at('ana', 'tag'))).to.deep.equal({
        ownerId: ana.id,
        ownerName: 'Ana',
        ownerPublicId: publicIdOf('ana'),
        viewers: { users: [{ id: ben.id, displayName: 'Ben' }], groups: ['crew'] },
      });
      expect(reloaded.styleGrantsOf(at('ana', 'team')).viewers).to.deep.equal({
        users: [],
        groups: ['crew'],
      });
      await rejects(
        store.setViewers('overlay', at('ana', 'tag'), { userIds: [ben.id + 100], groups: [] }),
        'invalid',
      );
    });

    it(`refuses a viewer row naming both a user and a group, or neither ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const { id } = await store.create({ slug: 'tag', name: 'Tag' });

      for (const [userId, group] of [
        [ana.id, 'crew'],
        [null, null],
      ]) {
        const err = await pool
          .query(
            'INSERT INTO overlay_viewers (overlay_id, user_id, group_name) VALUES ($1, $2, $3)',
            [id, userId, group],
          )
          .catch((e: { code?: string }) => e);
        expect((err as { code?: string }).code).to.equal('23514');
      }
    });

    it(`unowns an overlay and drops its viewer rows when the user is deleted ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'tag', name: 'Tag', owner: owner(ana, 'ana', 'Ana') });
      await store.create({ slug: 'board', name: 'Board', owner: owner(ben, 'ben', 'Ben') });
      await store.setViewers('overlay', at('ben', 'board'), { userIds: [ana.id], groups: [] });

      await pool.query('DELETE FROM users WHERE id = $1', [ana.id]);

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.list().find((m) => m.slug === 'tag')?.path).to.match(/^_\d+\/tag$/);
      expect(reloaded.grantsOf(at('ben', 'board')).viewers.users).to.deep.equal([]);
    });

    it(`allows a slug once per owner ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      const insert = (owner: number) =>
        pool.query("INSERT INTO overlays (slug, name, owner_id) VALUES ('tag', 'Tag', $1)", [
          owner,
        ]);

      await insert(ana.id);
      await insert(ben.id);
      const err = await insert(ana.id).catch((e: { code?: string }) => e);

      expect((err as { code?: string }).code).to.equal('23505');
    });

    it(`keeps one key per user and overlay, dropped with either ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      const { id } = await store.create({
        slug: 'tag',
        name: 'Tag',
        owner: owner(ana, 'ana', 'Ana'),
      });
      const key = (userId: number, value: string) =>
        pool.query('INSERT INTO overlay_keys (overlay_id, user_id, key) VALUES ($1, $2, $3)', [
          id,
          userId,
          value,
        ]);

      await key(ana.id, 'a'.repeat(22));
      await key(ben.id, 'b'.repeat(22));
      const twice = await key(ana.id, 'c'.repeat(22)).catch((e: { code?: string }) => e);
      await pool.query('DELETE FROM users WHERE id = $1', [ben.id]);
      const afterUser = (await pool.query('SELECT user_id FROM overlay_keys')).rows.map(
        (r) => r.user_id,
      );
      await pool.query('DELETE FROM overlays WHERE id = $1', [id]);
      const afterOverlay = (await pool.query('SELECT count(*)::int AS n FROM overlay_keys')).rows[0]
        .n;

      expect((twice as { code?: string }).code).to.equal('23505');
      expect(afterUser).to.deep.equal([ana.id]);
      expect(afterOverlay).to.equal(0);
    });

    it(`claims only unowned overlays and styles, suffixing a slug the user has ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      const ben = await user('ben', 'Ben');
      await store.create({ slug: 'old', name: 'Old' });
      await store.create({ slug: 'old', name: 'Old', owner: owner(ana, 'ana', 'Ana') });
      await store.createStyle({ slug: 'team', name: 'Team' });
      await store.create({ slug: 'mine', name: 'Mine', owner: owner(ben, 'ben', 'Ben') });

      expect(await store.claim(owner(ana, 'ana', 'Ana'))).to.equal(2);

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(reloaded.grantsOf(at('ana', 'old-2')).ownerId).to.equal(ana.id);
      expect(reloaded.styleGrantsOf(at('ana', 'team')).ownerId).to.equal(ana.id);
      expect(reloaded.grantsOf(at('ben', 'mine')).ownerId).to.equal(ben.id);
    });

    it(`keeps a user's OBS key across reloads and serves it while they have access ${TestTypes.EXTERNAL}`, async () => {
      const ana = await user('ana', 'Ana');
      await store.create({ slug: 'tag', name: 'Tag', owner: owner(ana, 'ana', 'Ana') });
      const key = await store.ensureKey(at('ana', 'tag'), ana.id);

      const reloaded = new OverlayStore(pool);
      await reloaded.load();
      expect(await reloaded.ensureKey(at('ana', 'tag'), ana.id)).to.equal(key);
      expect(reloaded.serve(at('ana', 'tag'), key)?.meta.slug).to.equal('tag');

      const fresh = await reloaded.resetKey(at('ana', 'tag'), ana.id);
      expect(reloaded.serve(at('ana', 'tag'), key)).to.equal(null);
      expect(reloaded.serve(at('ana', 'tag'), fresh)?.meta.slug).to.equal('tag');
    });
  });

  describe('first-run seed', () => {
    // The service's pool is the shared test pool; its end() must not close it.
    const service = () =>
      new OverlayService(
        DATABASE_URL!,
        silent,
        {
          inputsFor: () => null,
          liveKeys: () => [],
          playerCar: () => null,
          occupant: () => null,
          viewOf: async () => null,
          carsOf: async () => 'all',
          staticRoots: [],
        },
        () =>
          ({
            on() {},
            end: async () => {},
            query: (...args: unknown[]) =>
              (pool.query as (...a: unknown[]) => Promise<unknown>)(...args),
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
      expect(
        reloaded.require(reloaded.list()[0].path).files.get('index.njk')!.content.toString(),
      ).to.equal(loadDriverTagSeed());
    });
  });

  it('keeps the last version a person saved through agent writes, until restore or a person saves', async () => {
    await store.create({ slug: 'agent', name: 'Agent', owner: ME });
    const read = (file: string) => store.require(P('agent')).files.get(file);
    const agent = (file: string, text: string) =>
      store.saveFile(P('agent'), file, Buffer.from(text), read(file)?.etag ?? null, 'agent');
    const changes = async () =>
      (await store.agentChanges('overlay', P('agent'))).map((c) => [c.path, c.created]);

    const mine = read('index.njk')!.content.toString();
    await agent('index.njk', 'one');
    await agent('index.njk', 'two');
    await agent('extra.css', 'a {}');
    expect(await changes()).to.deep.equal([
      ['extra.css', true],
      ['index.njk', false],
    ]);

    expect(await store.restore('overlay', P('agent'))).to.have.members(['extra.css', 'index.njk']);
    expect(read('index.njk')!.content.toString()).to.equal(mine);
    expect(read('extra.css')).to.equal(undefined);
    expect(await changes()).to.deep.equal([]);
    await rejects(store.restore('overlay', P('agent'), 'index.njk'), 'not_found');

    // A person's save, rename or delete settles the file.
    await agent('index.njk', 'three');
    await agent('style.css', 'b {}');
    await agent('extra.css', 'c {}');
    await store.saveFile(P('agent'), 'index.njk', Buffer.from('by hand'));
    await store.renameFile(P('agent'), 'extra.css', 'moved.css');
    await store.deleteFile(P('agent'), 'style.css');
    expect(await changes()).to.deep.equal([]);
  });

  it('restores one style file and drops backups with the item', async () => {
    await store.createStyle({ slug: 'look', name: 'Look', owner: ME });
    const before = store.requireStyle(P('look')).files.get('style.css')!;
    await store.saveStyleFile(P('look'), 'style.css', Buffer.from('x {}'), before.etag, 'agent');

    expect(await store.restore('style', P('look'), 'style.css')).to.deep.equal(['style.css']);
    expect(store.requireStyle(P('look')).files.get('style.css')!.etag).to.equal(before.etag);

    await store.saveStyleFile(P('look'), 'style.css', Buffer.from('y {}'), before.etag, 'agent');
    await store.deleteStyle(P('look'));
    const left = await pool.query('SELECT count(*)::int AS n FROM overlay_style_file_backups');
    expect(left.rows[0].n).to.equal(0);
  });
});
