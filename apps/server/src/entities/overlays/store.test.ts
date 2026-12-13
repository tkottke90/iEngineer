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
    it(`should read all four overlay tables ${TestTypes.EXTERNAL}`, async () => {
      await create().load();

      expect(pool.query.getCalls().map((c) => c.args[0])).to.have.members([
        'SELECT * FROM overlay_styles',
        'SELECT * FROM overlay_style_files',
        'SELECT * FROM overlays',
        'SELECT * FROM overlay_files',
      ]);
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

      assert.calledWith(client.query, match(/INSERT INTO overlays /), ['driver-tag', 'Driver tag', null, null]);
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
});
