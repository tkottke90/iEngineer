import { expect } from 'chai';
import type { Pool } from 'pg';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { OverlayStore } from './store.js';

// Contract: pg@8.23.1 `pool.query(text, values)` → `{ rows }`, `pool.connect()` → client with `query` and `release`.
// Rows are shaped like the columns of migrations overlays / overlay_files / overlay_styles / overlay_style_files.

const AT = '2026-12-13T12:00:00.000Z';
const OUTAGE = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });

const overlayRow = (o: Record<string, unknown> = {}) => ({
  id: 1,
  slug: 'driver-tag',
  name: 'Driver tag',
  width: null,
  height: null,
  poll_ms: 500,
  live: true,
  style_id: null,
  created_at: AT,
  updated_at: AT,
  ...o,
});
const styleRow = { id: 7, slug: 'team', name: 'Team', created_at: AT, updated_at: AT };
const fileRow = (owner: Record<string, number>, path: string, content: string, contentType: string) => ({
  ...owner,
  path,
  content: Buffer.from(content),
  content_type: contentType,
  size: content.length,
  etag: `e-${path}`,
  updated_at: AT,
});

/** Answers each load SELECT by table. */
function loadRows(tables: Partial<Record<string, unknown[]>>) {
  return (text: string) => {
    const table = /FROM (\w+)/.exec(text)?.[1] ?? '';
    return Promise.resolve({ rows: tables[table] ?? [] });
  };
}

describe('OverlayStore', () => {
  let pool: { query: SinonStub; connect: SinonStub };
  let client: { query: SinonStub; release: SinonStub };

  beforeEach(() => {
    client = { query: stub(), release: stub() };
    client.query.resolves({ rows: [] });
    client.query.withArgs(match(/INSERT INTO overlays /)).resolves({ rows: [overlayRow()] });
    client.query
      .withArgs(match(/INSERT INTO overlay_files/))
      .callsFake((_text: string, values: unknown[]) =>
        Promise.resolve({
          rows: [fileRow({ overlay_id: 1 }, values[1] as string, String(values[2]), values[3] as string)],
        }),
      );
    pool = { query: stub().callsFake(loadRows({})), connect: stub().resolves(client) };
  });

  afterEach(() => {
    restore();
  });

  const create = () => new OverlayStore(pool as unknown as Pool);

  describe('#load', () => {
    it(`should read the overlay, style, file and viewer tables ${TestTypes.EXTERNAL}`, async () => {
      await create().load();

      const tables = pool.query.getCalls().map((c) => /FROM (\w+)/.exec(String(c.args[0]))?.[1]);
      expect(tables).to.have.members([
        'overlay_styles',
        'overlay_style_files',
        'overlay_style_viewers',
        'overlays',
        'overlay_files',
        'overlay_viewers',
      ]);
    });

    it(`should read each owner's name with the overlays and styles ${TestTypes.EXTERNAL}`, async () => {
      await create().load();

      const sql = pool.query.getCalls().map((c) => String(c.args[0]));
      expect(sql.filter((q) => /LEFT JOIN users u ON u.id = \w+\.owner_id/.test(q))).to.have.length(2);
    });

    it(`should map an overlay's owner and viewers ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlays: [overlayRow({ owner_id: 3, owner_name: 'Ana' })],
          overlay_viewers: [
            { overlay_id: 1, user_id: 4, group_name: null, user_name: 'Ben' },
            { overlay_id: 1, user_id: null, group_name: 'crew', user_name: null },
          ],
        }),
      );
      const store = create();

      await store.load();

      expect(store.grantsOf('driver-tag')).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        viewers: { users: [{ id: 4, displayName: 'Ben' }], groups: ['crew'] },
      });
    });

    it(`should map a style's owner and viewers ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlay_styles: [{ ...styleRow, owner_id: 3, owner_name: 'Ana' }],
          overlay_style_viewers: [{ style_id: 7, user_id: null, group_name: 'crew', user_name: null }],
        }),
      );
      const store = create();

      await store.load();

      expect(store.styleGrantsOf('team')).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        viewers: { users: [], groups: ['crew'] },
      });
    });

    it(`should leave an overlay with no owner unowned ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(loadRows({ overlays: [overlayRow({ owner_id: null, owner_name: null })] }));
      const store = create();

      await store.load();

      expect(store.grantsOf('driver-tag')).to.deep.equal({
        ownerId: null,
        ownerName: null,
        viewers: { users: [], groups: [] },
      });
    });

    it(`should be ready after loading ${TestTypes.EXTERNAL}`, async () => {
      const store = create();

      await store.load();

      expect(store.ready).to.equal(true);
    });

    it(`should not be ready before loading ${TestTypes.UNIT}`, () => {
      expect(create().ready).to.equal(false);
    });

    it(`should stay not ready when a read fails ${TestTypes.EXTERNAL}`, async () => {
      pool.query.rejects(OUTAGE());
      const store = create();

      await store.load().catch(() => {});

      expect(store.ready).to.equal(false);
    });

    it(`should map overlay rows to bundles with their files ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlays: [overlayRow()],
          overlay_files: [fileRow({ overlay_id: 1 }, 'index.njk', 'x', 'text/plain; charset=utf-8')],
        }),
      );
      const store = create();

      await store.load();

      expect(store.get('driver-tag')?.meta).to.deep.equal({
        id: 1,
        slug: 'driver-tag',
        name: 'Driver tag',
        width: null,
        height: null,
        pollMs: 500,
        live: true,
        styleSlug: null,
        createdAt: Date.parse(AT),
        updatedAt: Date.parse(AT),
      });
      expect([...store.get('driver-tag')!.files.keys()]).to.deep.equal(['index.njk']);
    });

    it(`should resolve an overlay's style id to the style's slug ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(loadRows({ overlays: [overlayRow({ style_id: 7 })], overlay_styles: [styleRow] }));
      const store = create();

      await store.load();

      expect(store.get('driver-tag')?.meta.styleSlug).to.equal('team');
    });

    it(`should attach style files to their style ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlay_styles: [styleRow],
          overlay_style_files: [fileRow({ style_id: 7 }, 'style.css', 'b{}', 'text/css; charset=utf-8')],
        }),
      );
      const store = create();

      await store.load();

      expect(store.getStyle('team')?.files.get('style.css')?.etag).to.equal('e-style.css');
    });
  });

  describe('#create', () => {
    const input = () => ({
      slug: 'driver-tag',
      name: 'Driver tag',
      files: [{ path: 'index.njk', content: Buffer.from('<p>{{ player.name }}</p>') }],
    });

    it(`should insert the overlay and its files in one transaction ${TestTypes.EXTERNAL}`, async () => {
      const store = create();
      await store.load();

      await store.create(input());

      const sql = client.query.getCalls().map((c) => String(c.args[0]).trim().split(/\s+/).slice(0, 3).join(' '));
      expect(sql).to.deep.equal(['BEGIN', 'INSERT INTO overlays', 'INSERT INTO overlay_files', 'COMMIT']);
    });

    it(`should send the slug, the name and no size ${TestTypes.EXTERNAL}`, async () => {
      const store = create();
      await store.load();

      await store.create(input());

      assert.calledWith(client.query, match(/INSERT INTO overlays /), ['driver-tag', 'Driver tag', null, null, null]);
    });

    it(`should release the client after committing ${TestTypes.EXTERNAL}`, async () => {
      const store = create();
      await store.load();

      await store.create(input());

      assert.calledOnce(client.release);
    });

    it(`should add the created overlay to the cache ${TestTypes.EXTERNAL}`, async () => {
      const store = create();
      await store.load();

      await store.create(input());

      expect(store.get('driver-tag')?.files.has('index.njk')).to.equal(true);
    });

    it(`should roll back when a file insert fails ${TestTypes.EXTERNAL}`, async () => {
      client.query.withArgs(match(/INSERT INTO overlay_files/)).rejects(OUTAGE());
      const store = create();
      await store.load();

      await store.create(input()).catch(() => {});

      assert.calledWith(client.query, 'ROLLBACK');
      assert.neverCalledWith(client.query, 'COMMIT');
    });

    it(`should leave the cache unchanged when the transaction fails ${TestTypes.EXTERNAL}`, async () => {
      client.query.withArgs(match(/INSERT INTO overlay_files/)).rejects(OUTAGE());
      const store = create();
      await store.load();

      await store.create(input()).catch(() => {});

      expect(store.get('driver-tag')).to.equal(undefined);
    });

    it(`should reject as unavailable when the database is unreachable ${TestTypes.EXTERNAL}`, async () => {
      pool.connect.rejects(OUTAGE());
      const store = create();
      await store.load();

      const err = await store.create(input()).catch((e: unknown) => e);

      expect(err).to.include({ name: 'OverlayError', code: 'unavailable' });
    });

    it(`should map a unique violation to exists ${TestTypes.EXTERNAL}`, async () => {
      client.query
        .withArgs(match(/INSERT INTO overlays /))
        .rejects(Object.assign(new Error('duplicate key value'), { code: '23505' }));
      const store = create();
      await store.load();

      const err = await store.create(input()).catch((e: unknown) => e);

      expect(err).to.include({ code: 'exists' });
    });

    it(`should refuse to write before the store has loaded ${TestTypes.ORCHESTRATION}`, async () => {
      const err = await create()
        .create(input())
        .catch((e: unknown) => e);

      expect(err).to.include({ name: 'OverlayError' });
      assert.notCalled(pool.connect);
    });
  });

  describe('ownership', () => {
    const ANA = { id: 3, displayName: 'Ana' };
    const loadWith = async (tables: Partial<Record<string, unknown[]>>) => {
      pool.query.callsFake(loadRows(tables));
      const store = create();
      await store.load();
      return store;
    };

    it(`should insert a new overlay with its owner ${TestTypes.EXTERNAL}`, async () => {
      const store = await loadWith({});

      await store.create({ slug: 'driver-tag', name: 'Driver tag', owner: ANA });

      assert.calledWith(client.query, match(/INSERT INTO overlays /), ['driver-tag', 'Driver tag', null, null, 3]);
    });

    it(`should cache a new overlay as owned and unshared ${TestTypes.EXTERNAL}`, async () => {
      const store = await loadWith({});

      await store.create({ slug: 'driver-tag', name: 'Driver tag', owner: ANA });

      expect(store.grantsOf('driver-tag')).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        viewers: { users: [], groups: [] },
      });
    });

    it(`should give a duplicate to its copier, without the source's viewers ${TestTypes.EXTERNAL}`, async () => {
      client.query.withArgs(match(/INSERT INTO overlays /)).resolves({ rows: [overlayRow({ id: 2, slug: 'copy' })] });
      pool.query.withArgs(match(/UPDATE overlays SET slug/)).resolves({ rows: [overlayRow({ id: 2, slug: 'copy' })] });
      const store = await loadWith({
        overlays: [overlayRow({ owner_id: 9, owner_name: 'Zed' })],
        overlay_viewers: [{ overlay_id: 1, user_id: 3, group_name: null, user_name: 'Ana' }],
      });

      await store.duplicate('driver-tag', 'copy', 'Copy', ANA);

      expect(store.grantsOf('copy')).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        viewers: { users: [], groups: [] },
      });
    });

    it(`should keep an overlay's grants when its settings change ${TestTypes.EXTERNAL}`, async () => {
      pool.query.withArgs(match(/UPDATE overlays SET slug/)).resolves({ rows: [overlayRow({ slug: 'renamed' })] });
      const store = await loadWith({ overlays: [overlayRow({ owner_id: 3, owner_name: 'Ana' })] });

      await store.updateSettings('driver-tag', { slug: 'renamed' });

      expect(store.grantsOf('renamed').ownerId).to.equal(3);
    });

    it(`should insert a new style with its owner ${TestTypes.EXTERNAL}`, async () => {
      client.query.withArgs(match(/INSERT INTO overlay_styles /)).resolves({ rows: [styleRow] });
      client.query
        .withArgs(match(/INSERT INTO overlay_style_files/))
        .resolves({ rows: [fileRow({ style_id: 7 }, 'style.css', 'b{}', 'text/css; charset=utf-8')] });
      const store = await loadWith({});

      await store.createStyle({ slug: 'team', name: 'Team', owner: ANA });

      assert.calledWith(client.query, match(/INSERT INTO overlay_styles /), ['team', 'Team', 3]);
      expect(store.styleGrantsOf('team').ownerId).to.equal(3);
    });

    describe('#setViewers', () => {
      beforeEach(() => {
        client.query
          .withArgs(match(/FROM users WHERE id = ANY/))
          .resolves({ rows: [{ id: 4, displayName: 'Ben' }] });
      });

      it(`should replace an overlay's viewers in one transaction ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        await store.setViewers('overlay', 'driver-tag', { userIds: [4], groups: ['crew'] });

        const sql = client.query.getCalls().map((c) => String(c.args[0]).split(/\s+/).slice(0, 3).join(' '));
        expect(sql).to.deep.equal([
          'BEGIN',
          'SELECT id, "displayName"',
          'DELETE FROM overlay_viewers',
          'INSERT INTO overlay_viewers',
          'INSERT INTO overlay_viewers',
          'COMMIT',
        ]);
      });

      it(`should insert one row per user and per group ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        await store.setViewers('overlay', 'driver-tag', { userIds: [4], groups: ['crew'] });

        assert.calledWith(client.query, match(/\(overlay_id, user_id\)/), [1, 4]);
        assert.calledWith(client.query, match(/\(overlay_id, group_name\)/), [1, 'crew']);
      });

      it(`should write a style's viewers to the style table ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlay_styles: [styleRow] });

        await store.setViewers('style', 'team', { userIds: [], groups: ['crew'] });

        assert.calledWith(client.query, match(/DELETE FROM overlay_style_viewers WHERE style_id/), [7]);
        assert.calledWith(client.query, match(/\(style_id, group_name\)/), [7, 'crew']);
      });

      it(`should cache the new viewers with their names ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        const grants = await store.setViewers('overlay', 'driver-tag', { userIds: [4, 4], groups: ['crew'] });

        expect(grants.viewers).to.deep.equal({ users: [{ id: 4, displayName: 'Ben' }], groups: ['crew'] });
        expect(store.grantsOf('driver-tag').viewers).to.deep.equal(grants.viewers);
      });

      it(`should refuse an unknown user as invalid and roll back ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        const err = await store
          .setViewers('overlay', 'driver-tag', { userIds: [4, 5], groups: [] })
          .catch((e: unknown) => e);

        expect(err).to.include({ code: 'invalid', message: 'No user with id 5' });
        assert.calledWith(client.query, 'ROLLBACK');
      });

      it(`should leave the cached viewers when the database fails ${TestTypes.EXTERNAL}`, async () => {
        client.query.withArgs(match(/DELETE FROM overlay_viewers/)).rejects(OUTAGE());
        const store = await loadWith({
          overlays: [overlayRow()],
          overlay_viewers: [{ overlay_id: 1, user_id: null, group_name: 'old', user_name: null }],
        });

        await store.setViewers('overlay', 'driver-tag', { userIds: [], groups: ['crew'] }).catch(() => {});

        expect(store.grantsOf('driver-tag').viewers.groups).to.deep.equal(['old']);
      });

      it(`should refuse an unknown overlay as not found ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({});

        const err = await store.setViewers('overlay', 'nope', { userIds: [], groups: [] }).catch((e: unknown) => e);

        expect(err).to.include({ code: 'not_found' });
      });
    });

    describe('#claim', () => {
      it(`should give unowned overlays and styles to the user ${TestTypes.EXTERNAL}`, async () => {
        client.query.withArgs(match(/UPDATE overlays SET owner_id/)).resolves({ rows: [{ id: 1 }] });
        client.query.withArgs(match(/UPDATE overlay_styles SET owner_id/)).resolves({ rows: [{ id: 7 }] });
        const store = await loadWith({ overlays: [overlayRow()], overlay_styles: [styleRow] });

        const claimed = await store.claim(ANA);

        expect(claimed).to.equal(2);
        expect(store.grantsOf('driver-tag')).to.include({ ownerId: 3, ownerName: 'Ana' });
        expect(store.styleGrantsOf('team')).to.include({ ownerId: 3, ownerName: 'Ana' });
      });

      it(`should only update rows with no owner ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({});

        await store.claim(ANA);

        assert.calledWith(client.query, match(/UPDATE overlays SET owner_id = \$1 WHERE owner_id IS NULL/), [3]);
        assert.calledWith(client.query, match(/UPDATE overlay_styles SET owner_id = \$1 WHERE owner_id IS NULL/), [3]);
      });

      it(`should leave an owned overlay with its owner ${TestTypes.EXTERNAL}`, async () => {
        client.query.withArgs(match(/UPDATE overlays SET owner_id/)).resolves({ rows: [] });
        const store = await loadWith({ overlays: [overlayRow({ owner_id: 9, owner_name: 'Zed' })] });

        await store.claim(ANA);

        expect(store.grantsOf('driver-tag')).to.include({ ownerId: 9, ownerName: 'Zed' });
      });

      it(`should do nothing before the store has loaded ${TestTypes.ORCHESTRATION}`, async () => {
        const claimed = await create().claim(ANA);

        expect(claimed).to.equal(0);
        assert.notCalled(pool.connect);
      });
    });

    describe('#deleteStyle', () => {
      const users = () => ({
        overlay_styles: [styleRow],
        overlays: [
          overlayRow({ id: 1, slug: 'a', name: 'Alpha', style_id: 7 }),
          overlayRow({ id: 2, slug: 'b', name: 'Beta', style_id: 7 }),
          overlayRow({ id: 3, slug: 'c', name: 'Gamma', style_id: 7 }),
        ],
      });

      it(`should name every overlay using the style by default ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(users());

        const err = await store.deleteStyle('team').catch((e: unknown) => e);

        expect(err).to.include({
          code: 'in_use',
          message: 'Style "Team" is used by Alpha, Beta, Gamma. Detach it from those overlays first.',
        });
      });

      it(`should count the overlays the caller cannot see ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(users());

        const err = await store.deleteStyle('team', (b) => b.meta.slug === 'a').catch((e: unknown) => e);

        expect(err).to.include({
          message: 'Style "Team" is used by Alpha and 2 other overlays. Detach it from those overlays first.',
        });
      });

      it(`should only count when the caller can see none of them ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({ overlay_styles: [styleRow], overlays: [overlayRow({ style_id: 7 })] });

        const err = await store.deleteStyle('team', () => false).catch((e: unknown) => e);

        expect(err).to.include({
          message: 'Style "Team" is used by 1 other overlay. Detach it from those overlays first.',
        });
      });
    });
  });
});
