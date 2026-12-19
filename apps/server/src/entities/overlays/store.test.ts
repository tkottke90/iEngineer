import { expect } from 'chai';
import type { Pool } from 'pg';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { OverlayStore, freeSlug, pathOf } from './store.js';

// Contract: pg@8.23.1 `pool.query(text, values)` → `{ rows }`, `pool.connect()` → client with `query` and `release`.
// Rows are shaped like the columns of migrations overlays / overlay_files / overlay_styles / overlay_style_files.

const AT = '2026-12-13T12:00:00.000Z';
const OUTAGE = () =>
  Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });

// Ana owns the rows below unless a test says otherwise; Ben and Zed are other users.
const ANA_ID = 'a000000000000003';
const ZED_ID = 'f000000000000009';
const USERS = [
  { id: 3, displayName: 'Ana', public_id: ANA_ID, groups: ['crew'] },
  { id: 4, displayName: 'Ben', public_id: 'b000000000000004', groups: [] },
  { id: 9, displayName: 'Zed', public_id: ZED_ID, groups: [] },
];
/** Ana's path for a slug. */
const A = (slug: string) => `${ANA_ID}/${slug}`;
const Z = (slug: string) => `${ZED_ID}/${slug}`;

const overlayRow = (o: Record<string, unknown> = {}) => ({
  id: 1,
  slug: 'driver-tag',
  owner_id: 3,
  owner_name: 'Ana',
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
const styleRow = {
  id: 7,
  slug: 'team',
  owner_id: 3,
  owner_name: 'Ana',
  name: 'Team',
  created_at: AT,
  updated_at: AT,
};
const fileRow = (
  owner: Record<string, number>,
  path: string,
  content: string,
  contentType: string,
) => ({
  ...owner,
  path,
  content: Buffer.from(content),
  content_type: contentType,
  size: content.length,
  etag: `e-${path}`,
  updated_at: AT,
});

/** Answers each load SELECT by table; the users are USERS unless given. */
function loadRows(tables: Partial<Record<string, unknown[]>>) {
  const all: Partial<Record<string, unknown[]>> = { users: USERS, ...tables };
  return (text: string) => {
    const table = /FROM (\w+)/.exec(text)?.[1] ?? '';
    return Promise.resolve({ rows: all[table] ?? [] });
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
          rows: [
            fileRow({ overlay_id: 1 }, values[1] as string, String(values[2]), values[3] as string),
          ],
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
        'users',
        'overlay_keys',
      ]);
    });

    it(`should read each owner's name with the overlays and styles ${TestTypes.EXTERNAL}`, async () => {
      await create().load();

      const sql = pool.query.getCalls().map((c) => String(c.args[0]));
      expect(sql.filter((q) => /LEFT JOIN users u ON u.id = \w+\.owner_id/.test(q))).to.have.length(
        2,
      );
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

      expect(store.grantsOf(A('driver-tag'))).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        ownerPublicId: ANA_ID,
        viewers: { users: [{ id: 4, displayName: 'Ben' }], groups: ['crew'] },
      });
    });

    it(`should map a style's owner and viewers ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlay_styles: [{ ...styleRow, owner_id: 3, owner_name: 'Ana' }],
          overlay_style_viewers: [
            { style_id: 7, user_id: null, group_name: 'crew', user_name: null },
          ],
        }),
      );
      const store = create();

      await store.load();

      expect(store.styleGrantsOf(A('team'))).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        ownerPublicId: ANA_ID,
        viewers: { users: [], groups: ['crew'] },
      });
    });

    it(`should leave an overlay with no owner unowned ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({ overlays: [overlayRow({ owner_id: null, owner_name: null })] }),
      );
      const store = create();

      await store.load();

      expect(store.grantsOf('_1/driver-tag')).to.deep.equal({
        ownerId: null,
        ownerName: null,
        ownerPublicId: null,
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
          overlay_files: [
            fileRow({ overlay_id: 1 }, 'index.njk', 'x', 'text/plain; charset=utf-8'),
          ],
        }),
      );
      const store = create();

      await store.load();

      expect(store.get(A('driver-tag'))?.meta).to.deep.equal({
        id: 1,
        slug: 'driver-tag',
        path: A('driver-tag'),
        name: 'Driver tag',
        width: null,
        height: null,
        pollMs: 500,
        live: true,
        stylePath: null,
        createdAt: Date.parse(AT),
        updatedAt: Date.parse(AT),
      });
      expect([...store.get(A('driver-tag'))!.files.keys()]).to.deep.equal(['index.njk']);
    });

    it(`should resolve an overlay's style id to the style's path ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({ overlays: [overlayRow({ style_id: 7 })], overlay_styles: [styleRow] }),
      );
      const store = create();

      await store.load();

      expect(store.get(A('driver-tag'))?.meta.stylePath).to.equal(A('team'));
    });

    it(`should file an unowned overlay under a path no route reaches ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({ overlays: [overlayRow({ owner_id: null, owner_name: null })] }),
      );
      const store = create();

      await store.load();

      expect(store.list().map((m) => m.path)).to.deep.equal(['_1/driver-tag']);
    });

    it(`should attach style files to their style ${TestTypes.EXTERNAL}`, async () => {
      pool.query.callsFake(
        loadRows({
          overlay_styles: [styleRow],
          overlay_style_files: [
            fileRow({ style_id: 7 }, 'style.css', 'b{}', 'text/css; charset=utf-8'),
          ],
        }),
      );
      const store = create();

      await store.load();

      expect(store.getStyle(A('team'))?.files.get('style.css')?.etag).to.equal('e-style.css');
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

      const sql = client.query
        .getCalls()
        .map((c) => String(c.args[0]).trim().split(/\s+/).slice(0, 3).join(' '));
      expect(sql).to.deep.equal([
        'BEGIN',
        'INSERT INTO overlays',
        'INSERT INTO overlay_files',
        'COMMIT',
      ]);
    });

    it(`should send the slug, the name and no size ${TestTypes.EXTERNAL}`, async () => {
      const store = create();
      await store.load();

      await store.create(input());

      assert.calledWith(client.query, match(/INSERT INTO overlays /), [
        'driver-tag',
        'Driver tag',
        null,
        null,
        null,
      ]);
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

      expect(store.get('_1/driver-tag')?.files.has('index.njk')).to.equal(true);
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

      expect(store.list()).to.deep.equal([]);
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
    const ANA = { id: 3, displayName: 'Ana', publicId: ANA_ID };
    const loadWith = async (tables: Partial<Record<string, unknown[]>>) => {
      pool.query.callsFake(loadRows(tables));
      const store = create();
      await store.load();
      return store;
    };

    it(`should insert a new overlay with its owner ${TestTypes.EXTERNAL}`, async () => {
      const store = await loadWith({});

      await store.create({ slug: 'driver-tag', name: 'Driver tag', owner: ANA });

      assert.calledWith(client.query, match(/INSERT INTO overlays /), [
        'driver-tag',
        'Driver tag',
        null,
        null,
        3,
      ]);
    });

    it(`should cache a new overlay as owned and unshared ${TestTypes.EXTERNAL}`, async () => {
      const store = await loadWith({});

      await store.create({ slug: 'driver-tag', name: 'Driver tag', owner: ANA });

      expect(store.grantsOf(A('driver-tag'))).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        ownerPublicId: ANA_ID,
        viewers: { users: [], groups: [] },
      });
    });

    it(`should refuse a slug the owner already has ${TestTypes.UNIT}`, async () => {
      const store = await loadWith({ overlays: [overlayRow()] });

      const err = await store
        .create({ slug: 'driver-tag', name: 'Again', owner: ANA })
        .catch((e: unknown) => e);

      expect(err).to.include({ code: 'exists' });
    });

    it(`should allow a slug another owner has ${TestTypes.EXTERNAL}`, async () => {
      client.query
        .withArgs(match(/INSERT INTO overlays /))
        .resolves({ rows: [overlayRow({ id: 2 })] });
      const store = await loadWith({ overlays: [overlayRow({ owner_id: 9, owner_name: 'Zed' })] });

      await store.create({ slug: 'driver-tag', name: 'Mine', owner: ANA });

      expect(
        store
          .list()
          .map((m) => m.path)
          .sort(),
      ).to.deep.equal([A('driver-tag'), Z('driver-tag')].sort());
    });

    it(`should give a duplicate to its copier, without the source's viewers ${TestTypes.EXTERNAL}`, async () => {
      client.query
        .withArgs(match(/INSERT INTO overlays /))
        .resolves({ rows: [overlayRow({ id: 2, slug: 'copy' })] });
      pool.query
        .withArgs(match(/UPDATE overlays SET slug/))
        .resolves({ rows: [overlayRow({ id: 2, slug: 'copy' })] });
      const store = await loadWith({
        overlays: [overlayRow({ owner_id: 9, owner_name: 'Zed' })],
        overlay_viewers: [{ overlay_id: 1, user_id: 3, group_name: null, user_name: 'Ana' }],
      });

      await store.duplicate(Z('driver-tag'), 'copy', 'Copy', ANA);

      expect(store.grantsOf(A('copy'))).to.deep.equal({
        ownerId: 3,
        ownerName: 'Ana',
        ownerPublicId: ANA_ID,
        viewers: { users: [], groups: [] },
      });
    });

    it(`should keep an overlay's grants when its settings change ${TestTypes.EXTERNAL}`, async () => {
      pool.query
        .withArgs(match(/UPDATE overlays SET slug/))
        .resolves({ rows: [overlayRow({ slug: 'renamed' })] });
      const store = await loadWith({ overlays: [overlayRow({ owner_id: 3, owner_name: 'Ana' })] });

      await store.updateSettings(A('driver-tag'), { slug: 'renamed' });

      expect(store.grantsOf(A('renamed')).ownerId).to.equal(3);
      expect(store.get(A('driver-tag'))).to.equal(undefined);
    });

    it(`should refuse renaming to a slug the owner already has ${TestTypes.UNIT}`, async () => {
      const store = await loadWith({
        overlays: [overlayRow(), overlayRow({ id: 2, slug: 'other' })],
      });

      const err = await store
        .updateSettings(A('other'), { slug: 'driver-tag' })
        .catch((e: unknown) => e);

      expect(err).to.include({ code: 'exists' });
    });

    it(`should move an overlay's style path when the style's slug changes ${TestTypes.EXTERNAL}`, async () => {
      pool.query
        .withArgs(match(/UPDATE overlay_styles SET slug/))
        .resolves({ rows: [{ ...styleRow, slug: 'crew' }] });
      const store = await loadWith({
        overlays: [overlayRow({ style_id: 7 })],
        overlay_styles: [styleRow],
      });

      await store.updateStyle(A('team'), { slug: 'crew' });

      expect(store.get(A('driver-tag'))?.meta.stylePath).to.equal(A('crew'));
      expect(store.getStyle(A('team'))).to.equal(undefined);
    });

    it(`should insert a new style with its owner ${TestTypes.EXTERNAL}`, async () => {
      client.query.withArgs(match(/INSERT INTO overlay_styles /)).resolves({ rows: [styleRow] });
      client.query.withArgs(match(/INSERT INTO overlay_style_files/)).resolves({
        rows: [fileRow({ style_id: 7 }, 'style.css', 'b{}', 'text/css; charset=utf-8')],
      });
      const store = await loadWith({});

      await store.createStyle({ slug: 'team', name: 'Team', owner: ANA });

      assert.calledWith(client.query, match(/INSERT INTO overlay_styles /), ['team', 'Team', 3]);
      expect(store.styleGrantsOf(A('team')).ownerId).to.equal(3);
    });

    describe('#setViewers', () => {
      beforeEach(() => {
        client.query
          .withArgs(match(/FROM users WHERE id = ANY/))
          .resolves({ rows: [{ id: 4, displayName: 'Ben' }] });
      });

      it(`should replace an overlay's viewers in one transaction ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        await store.setViewers('overlay', A('driver-tag'), { userIds: [4], groups: ['crew'] });

        const sql = client.query
          .getCalls()
          .map((c) => String(c.args[0]).split(/\s+/).slice(0, 3).join(' '));
        expect(sql).to.deep.equal([
          'BEGIN',
          'SELECT id, COALESCE(chosen_name,',
          'DELETE FROM overlay_viewers',
          'INSERT INTO overlay_viewers',
          'INSERT INTO overlay_viewers',
          'COMMIT',
        ]);
      });

      it(`should insert one row per user and per group ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        await store.setViewers('overlay', A('driver-tag'), { userIds: [4], groups: ['crew'] });

        assert.calledWith(client.query, match(/\(overlay_id, user_id\)/), [1, 4]);
        assert.calledWith(client.query, match(/\(overlay_id, group_name\)/), [1, 'crew']);
      });

      it(`should write a style's viewers to the style table ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlay_styles: [styleRow] });

        await store.setViewers('style', A('team'), { userIds: [], groups: ['crew'] });

        assert.calledWith(
          client.query,
          match(/DELETE FROM overlay_style_viewers WHERE style_id/),
          [7],
        );
        assert.calledWith(client.query, match(/\(style_id, group_name\)/), [7, 'crew']);
      });

      it(`should cache the new viewers with their names ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        const grants = await store.setViewers('overlay', A('driver-tag'), {
          userIds: [4, 4],
          groups: ['crew'],
        });

        expect(grants.viewers).to.deep.equal({
          users: [{ id: 4, displayName: 'Ben' }],
          groups: ['crew'],
        });
        expect(store.grantsOf(A('driver-tag')).viewers).to.deep.equal(grants.viewers);
      });

      it(`should refuse an unknown user as invalid and roll back ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow()] });

        const err = await store
          .setViewers('overlay', A('driver-tag'), { userIds: [4, 5], groups: [] })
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

        await store
          .setViewers('overlay', A('driver-tag'), { userIds: [], groups: ['crew'] })
          .catch(() => {});

        expect(store.grantsOf(A('driver-tag')).viewers.groups).to.deep.equal(['old']);
      });

      it(`should refuse an unknown overlay as not found ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({});

        const err = await store
          .setViewers('overlay', 'nope', { userIds: [], groups: [] })
          .catch((e: unknown) => e);

        expect(err).to.include({ code: 'not_found' });
      });
    });

    describe('#claim', () => {
      const unowned = { owner_id: null, owner_name: null };
      const claimed = (table: string) =>
        match(
          new RegExp(
            `UPDATE ${table} SET owner_id = \\$1, slug = \\$2 WHERE id = \\$3 AND owner_id IS NULL`,
          ),
        );

      beforeEach(() => {
        client.query
          .withArgs(match(/SET owner_id = \$1, slug = \$2/))
          .callsFake((_t: string, v: unknown[]) => Promise.resolve({ rows: [{ id: v[2] }] }));
      });

      it(`should give unowned overlays and styles to the user ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({
          overlays: [overlayRow(unowned)],
          overlay_styles: [{ ...styleRow, ...unowned }],
        });

        const count = await store.claim(ANA);

        expect(count).to.equal(2);
        expect(store.grantsOf(A('driver-tag'))).to.include({
          ownerId: 3,
          ownerName: 'Ana',
          ownerPublicId: ANA_ID,
        });
        expect(store.styleGrantsOf(A('team'))).to.include({ ownerId: 3, ownerName: 'Ana' });
      });

      it(`should update only rows still unowned, keeping a free slug ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({ overlays: [overlayRow(unowned)] });

        await store.claim(ANA);

        assert.calledWith(client.query, claimed('overlays'), [3, 'driver-tag', 1]);
      });

      it(`should suffix a slug the user already has ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({
          overlays: [overlayRow(), overlayRow({ id: 2, ...unowned })],
        });

        await store.claim(ANA);

        assert.calledWith(client.query, claimed('overlays'), [3, 'driver-tag-2', 2]);
        expect(store.get(A('driver-tag-2'))?.meta.id).to.equal(2);
      });

      it(`should leave an owned overlay with its owner ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith({
          overlays: [overlayRow({ owner_id: 9, owner_name: 'Zed' })],
        });

        await store.claim(ANA);

        expect(store.grantsOf(Z('driver-tag'))).to.include({ ownerId: 9, ownerName: 'Zed' });
        assert.notCalled(pool.connect);
      });

      it(`should do nothing before the store has loaded ${TestTypes.ORCHESTRATION}`, async () => {
        const count = await create().claim(ANA);

        expect(count).to.equal(0);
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

        const err = await store.deleteStyle(A('team')).catch((e: unknown) => e);

        expect(err).to.include({
          code: 'in_use',
          message:
            'Style "Team" is used by Alpha, Beta, Gamma. Detach it from those overlays first.',
        });
      });

      it(`should count the overlays the caller cannot see ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(users());

        const err = await store
          .deleteStyle(A('team'), (b) => b.meta.slug === 'a')
          .catch((e: unknown) => e);

        expect(err).to.include({
          message:
            'Style "Team" is used by Alpha and 2 other overlays. Detach it from those overlays first.',
        });
      });

      it(`should only count when the caller can see none of them ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({
          overlay_styles: [styleRow],
          overlays: [overlayRow({ style_id: 7 })],
        });

        const err = await store.deleteStyle(A('team'), () => false).catch((e: unknown) => e);

        expect(err).to.include({
          message: 'Style "Team" is used by 1 other overlay. Detach it from those overlays first.',
        });
      });
    });
  });

  describe('OBS URL keys', () => {
    const KEY_A = 'A'.repeat(22);
    const KEY_B = 'B'.repeat(22);
    const loadWith = async (tables: Partial<Record<string, unknown[]>>) => {
      pool.query.callsFake(loadRows(tables));
      const store = create();
      await store.load();
      return store;
    };
    const shared = (viewer: Record<string, unknown>) => ({
      overlays: [overlayRow()],
      overlay_viewers: [
        { overlay_id: 1, group_name: null, user_id: null, user_name: null, ...viewer },
      ],
      overlay_keys: [
        { overlay_id: 1, user_id: 3, key: KEY_A },
        { overlay_id: 1, user_id: 4, key: KEY_B },
      ],
    });

    describe('#keyHolder', () => {
      it(`should name the user each key belongs to ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect([store.keyHolder(KEY_A), store.keyHolder(KEY_B)]).to.deep.equal([3, 4]);
      });

      it(`should name nobody for an unknown key ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect(store.keyHolder('C'.repeat(22))).to.equal(null);
      });
    });

    describe('#serve', () => {
      it(`should serve the owner's key ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect(store.serve(A('driver-tag'), KEY_A)?.meta.id).to.equal(1);
      });

      it(`should serve a viewer's key while shared with them ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({ user_id: 4, user_name: 'Ben' }));

        expect(store.serve(A('driver-tag'), KEY_B)?.meta.id).to.equal(1);
      });

      it(`should serve a viewer's key through their groups snapshot ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({ group_name: 'pit' }));
        store.noteUser({
          id: 4,
          displayName: 'Ben',
          publicId: 'b000000000000004',
          groups: ['pit'],
        });

        expect(store.serve(A('driver-tag'), KEY_B)?.meta.id).to.equal(1);
      });

      it(`should refuse a viewer's key once unshared ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect(store.serve(A('driver-tag'), KEY_B)).to.equal(null);
      });

      it(`should refuse a key whose user has left the shared group ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({ group_name: 'pit' }));

        expect(store.serve(A('driver-tag'), KEY_B)).to.equal(null);
      });

      it(`should refuse another overlay's key ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({
          overlays: [overlayRow(), overlayRow({ id: 2, slug: 'board' })],
          overlay_keys: [{ overlay_id: 2, user_id: 3, key: KEY_A }],
        });

        expect(store.serve(A('driver-tag'), KEY_A)).to.equal(null);
      });

      it(`should refuse an unknown key ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect(store.serve(A('driver-tag'), 'C'.repeat(22))).to.equal(null);
      });

      it(`should refuse a path that does not exist ${TestTypes.UNIT}`, async () => {
        const store = await loadWith(shared({}));

        expect(store.serve(A('nope'), KEY_A)).to.equal(null);
      });

      it(`should refuse a key whose user the store does not know ${TestTypes.UNIT}`, async () => {
        const store = await loadWith({ ...shared({}), users: [] });

        expect(store.serve('_1/driver-tag', KEY_A)).to.equal(null);
      });
    });

    describe('#ensureKey', () => {
      it(`should answer the cached key without a query ${TestTypes.EXTERNAL}`, async () => {
        const store = await loadWith(shared({}));

        expect(await store.ensureKey(A('driver-tag'), 3)).to.equal(KEY_A);
        assert.notCalled(pool.connect);
      });

      it(`should make a 22-character key on first use ${TestTypes.EXTERNAL}`, async () => {
        client.query
          .withArgs(match(/INSERT INTO overlay_keys/))
          .callsFake((_t: string, v: unknown[]) => Promise.resolve({ rows: [{ key: v[2] }] }));
        const store = await loadWith({ overlays: [overlayRow()] });

        const key = await store.ensureKey(A('driver-tag'), 3);

        expect(key).to.match(/^[A-Za-z0-9_-]{22}$/);
        expect(store.serve(A('driver-tag'), key)?.meta.id).to.equal(1);
      });

      it(`should insert without overwriting an existing key ${TestTypes.EXTERNAL}`, async () => {
        client.query.withArgs(match(/INSERT INTO overlay_keys/)).resolves({ rows: [] });
        client.query
          .withArgs(match(/SELECT key FROM overlay_keys/))
          .resolves({ rows: [{ key: KEY_B }] });
        const store = await loadWith({ overlays: [overlayRow()] });

        const key = await store.ensureKey(A('driver-tag'), 3);

        assert.calledWith(client.query, match(/ON CONFLICT \(overlay_id, user_id\) DO NOTHING/));
        expect(key).to.equal(KEY_B);
      });
    });

    describe('#resetKey', () => {
      it(`should replace the key so the old one stops working ${TestTypes.EXTERNAL}`, async () => {
        pool.query
          .withArgs(match(/INSERT INTO overlay_keys/))
          .callsFake((_t: string, v: unknown[]) => Promise.resolve({ rows: [{ key: v[2] }] }));
        const store = await loadWith(shared({}));

        const key = await store.resetKey(A('driver-tag'), 3);

        expect(key).to.not.equal(KEY_A);
        expect(store.serve(A('driver-tag'), KEY_A)).to.equal(null);
        expect(store.serve(A('driver-tag'), key)?.meta.id).to.equal(1);
      });

      it(`should upsert on the overlay and user ${TestTypes.EXTERNAL}`, async () => {
        pool.query.withArgs(match(/INSERT INTO overlay_keys/)).resolves({ rows: [{ key: KEY_B }] });
        const store = await loadWith({ overlays: [overlayRow()] });

        await store.resetKey(A('driver-tag'), 3);

        assert.calledWith(
          pool.query,
          match(/ON CONFLICT \(overlay_id, user_id\) DO UPDATE SET key = EXCLUDED.key/),
        );
      });
    });

    it(`should drop an overlay's keys when it is deleted ${TestTypes.EXTERNAL}`, async () => {
      const store = await loadWith(shared({}));

      await store.delete(A('driver-tag'));

      expect(await store.ensureKey(A('driver-tag'), 3).catch((e: unknown) => e)).to.include({
        code: 'not_found',
      });
    });
  });

  describe('#renameUser', () => {
    const loaded = async () => {
      pool.query.callsFake(
        loadRows({
          overlays: [overlayRow({ owner_id: 3, owner_name: 'Ana' })],
          overlay_viewers: [{ overlay_id: 1, user_id: 4, group_name: null, user_name: 'Ben' }],
          overlay_styles: [{ ...styleRow, owner_id: 3, owner_name: 'Ana' }],
        }),
      );
      const store = create();
      await store.load();
      return store;
    };

    it(`should rename the owner of the overlays and styles they own ${TestTypes.UNIT}`, async () => {
      const store = await loaded();

      store.renameUser(3, 'Speedy A');

      expect(store.grantsOf(A('driver-tag')).ownerName).to.equal('Speedy A');
      expect(store.styleGrantsOf(A('team')).ownerName).to.equal('Speedy A');
    });

    it(`should rename a viewer where they view ${TestTypes.UNIT}`, async () => {
      const store = await loaded();

      store.renameUser(4, 'Benny');

      expect(store.grantsOf(A('driver-tag')).viewers.users).to.deep.equal([
        { id: 4, displayName: 'Benny' },
      ]);
    });

    it(`should leave other users' names alone ${TestTypes.UNIT}`, async () => {
      const store = await loaded();

      store.renameUser(9, 'Nobody');

      expect(store.grantsOf(A('driver-tag')).ownerName).to.equal('Ana');
    });

    it(`should read the chosen name over the stored one when loading ${TestTypes.EXTERNAL}`, async () => {
      await loaded();

      const sql = pool.query.getCalls().map((c) => String(c.args[0]));
      expect(
        sql.filter((q) => q.includes('COALESCE(u.chosen_name, u."displayName")')),
      ).to.have.length(4);
    });
  });

  describe('#noteUser', () => {
    it(`should update a known user's groups snapshot ${TestTypes.UNIT}`, async () => {
      const store = create();
      await store.load();

      store.noteUser({ id: 4, displayName: 'Ben', publicId: 'b000000000000004', groups: ['pit'] });

      expect(store.callerOf(4)).to.deep.equal({ id: 4, groups: ['pit'] });
    });

    it(`should add a user the store has not seen ${TestTypes.UNIT}`, async () => {
      const store = create();
      await store.load();

      store.noteUser({ id: 12, displayName: 'New', publicId: 'c00000000000000c', groups: [] });

      expect(store.callerOf(12)).to.deep.equal({ id: 12, groups: [] });
    });

    it(`should know no caller for an unknown user ${TestTypes.UNIT}`, async () => {
      const store = create();
      await store.load();

      expect(store.callerOf(99)).to.equal(undefined);
    });
  });
});

describe('freeSlug', () => {
  it(`should keep a slug nobody has ${TestTypes.UNIT}`, () => {
    expect(freeSlug('tag', new Set(['board']))).to.equal('tag');
  });

  it(`should add -2 to a taken slug ${TestTypes.UNIT}`, () => {
    expect(freeSlug('tag', new Set(['tag']))).to.equal('tag-2');
  });

  it(`should count up past taken suffixes ${TestTypes.UNIT}`, () => {
    expect(freeSlug('tag', new Set(['tag', 'tag-2', 'tag-3']))).to.equal('tag-4');
  });

  it(`should cut a long slug to fit the suffix in 63 characters ${TestTypes.UNIT}`, () => {
    const long = 'a'.repeat(63);

    expect(freeSlug(long, new Set([long]))).to.equal(`${'a'.repeat(61)}-2`);
  });
});

describe('pathOf', () => {
  it(`should join the owner's public id and the slug ${TestTypes.UNIT}`, () => {
    expect(pathOf('a000000000000003', 'tag', 1)).to.equal('a000000000000003/tag');
  });

  it(`should file an unowned item under its id ${TestTypes.UNIT}`, () => {
    expect(pathOf(null, 'tag', 7)).to.equal('_7/tag');
  });
});
