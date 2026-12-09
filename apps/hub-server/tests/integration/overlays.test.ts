/**
 * Overlay store against real PostgreSQL. Requires DATABASE_URL pointing at a
 * DISPOSABLE database (overlay tables are emptied); skipped otherwise.
 */
import { describe, it, before, after, beforeEach } from 'mocha';
import { expect } from 'chai';
import pg from 'pg';
import { runMigrations } from '../../src/db/client.js';
import { OverlayStore } from '../../src/overlays/store.js';
import { OverlayError } from '../../src/overlays/files.js';
import { seedOverlays } from '../../src/overlays/seed.js';

const DATABASE_URL = process.env.DATABASE_URL;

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
  this.timeout(20_000);
  let pool: pg.Pool;
  let store: OverlayStore;

  before(async function () {
    if (!DATABASE_URL) return this.skip();
    pool = new pg.Pool({ connectionString: DATABASE_URL });
    await runMigrations(pool);
  });

  after(async () => {
    await pool?.end();
  });

  beforeEach(async function () {
    if (!DATABASE_URL) return this.skip();
    await pool.query('DELETE FROM overlays');
    await pool.query('DELETE FROM overlay_styles');
    store = new OverlayStore(pool);
    await store.load();
  });

  it('creates an overlay with starter files and lists it', async () => {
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

  it('saves files with an etag guard against lost updates', async () => {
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

  it('renames and deletes files but protects the entry template', async () => {
    await store.create({ slug: 'tag', name: 'Tag' });
    await store.renameFile('tag', 'style.css', 'css/main.css');
    expect(store.require('tag').files.has('css/main.css')).to.equal(true);
    await rejects(store.renameFile('tag', 'index.njk', 'other.njk'), 'invalid');
    await rejects(store.deleteFile('tag', 'index.njk'), 'invalid');
    await store.deleteFile('tag', 'css/main.css');
    expect([...store.require('tag').files.keys()]).to.deep.equal(['index.njk']);
  });

  it('updates settings (including slug), duplicates and deletes overlays', async () => {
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

  it('keeps serving from memory when PostgreSQL is gone, and refuses writes', async () => {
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
    it('creates a style with style.css, guards saves and limits file types', async () => {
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

    it('attaches and detaches, follows renames and survives a reload', async () => {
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

    it('refuses to delete a style in use, naming the overlays', async () => {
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

  it('seeds driver-tag once on an empty store', async () => {
    await seedOverlays(store, '<p>{{ player.name }}</p>', []);
    await seedOverlays(store, 'ignored', []);
    expect(store.list().map((m) => m.slug)).to.deep.equal(['driver-tag']);
    expect(store.require('driver-tag').files.get('index.njk')!.content.toString()).to.equal(
      '<p>{{ player.name }}</p>',
    );
  });
});
