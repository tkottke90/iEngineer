import { expect } from 'chai';
import type { RequestHandler } from 'express';
import { restore, stub } from 'sinon';
import type { NamespacedLogger } from '@tkottke90/logger';
import { TestTypes } from '../../test/helpers/test-types.js';
import { grants } from '../../test/helpers/grants.js';
import { callRouterRaw } from '../../test/helpers/router-harness.js';
import { kindOf } from '../entities/overlays/files.js';
import { OverlayRenderer } from '../entities/overlays/render.js';
import type { OverlayBundle, StyleBundle } from '../entities/overlays/store.js';
import type { OverlayDataFeed } from '../entities/overlays/data-feed.js';
import { sampleContext } from '../entities/overlays/sample.js';
import { PreviewStore } from '../entities/overlays/previews.js';
import type { ExposedMetric } from '../entities/overlays/metrics/types.js';
import { bundleRev, createOverlayRouter, overlayCsp, pathFrom } from './overlays.js';

// Ported from the "overlay routes" block of apps/hub-server/tests/unit/overlays/render.test.ts, onto the router
// harness. Paths are relative to the /o mount.

const ctx = sampleContext(10, 1_000);
const AVG_LAP: ExposedMetric = {
  id: 5,
  slug: 'avg_lap',
  name: 'Average lap',
  definition: {
    source: 'laps',
    field: 'lap_time',
    aggregation: 'avg',
    filter: {},
    window: { kind: 'all' },
  },
  stamp: 'u1',
};
const ASSETS = {
  runtimeJs: '/*runtime*/',
  filtersJs: '/*filters*/',
  nunjucksSlim: '/*nj*/',
  idiomorphEsm: '/*morph*/',
};

// An overlay's keyed URL (Docs/Specs/overlay-public-urls.md), under the /o mount.
const OWNER = '0123456789abcdef';
const KEY = 'K'.repeat(22);
const PATH = `${OWNER}/demo`;
const BASE = `/${PATH}/${KEY}`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const files = (o: Record<string, string>) =>
  Object.entries(o).map(([path, content]) => ({ path, content: Buffer.from(content) }));

function bundle(live = true, extra: Record<string, string> = {}): OverlayBundle {
  const fileList = files({
    'index.njk': '<html><body>{{ player.name }}</body></html>',
    'style.css': 'b{}',
    ...extra,
  });
  return {
    meta: {
      id: 1,
      slug: 'demo',
      path: PATH,
      name: 'Demo',
      width: null,
      height: null,
      pollMs: 750,
      live,
      stylePath: null,
      createdAt: 0,
      updatedAt: 0,
    },
    files: new Map(
      fileList.map((f) => [
        f.path,
        {
          path: f.path,
          content: f.content,
          contentType: kindOf(f.path)!.contentType,
          size: f.content.length,
          etag: `e-${f.path}`,
          updatedAt: 0,
        },
      ]),
    ),
    grants: grants(),
    styleId: null,
  };
}

function style(css = 'b{}'): StyleBundle {
  const fileList = files({ 'style.css': css, 'fonts/brand.woff2': 'wOF2' });
  return {
    meta: { id: 7, slug: 'team', path: `${OWNER}/team`, name: 'Team', createdAt: 0, updatedAt: 0 },
    files: new Map(
      fileList.map((f) => [
        f.path,
        {
          path: f.path,
          content: f.content,
          contentType: kindOf(f.path)!.contentType,
          size: f.content.length,
          etag: `s-${f.path}-${f.content.toString()}`,
          updatedAt: 0,
        },
      ]),
    ),
    grants: grants(),
  };
}

function styled(live = true): OverlayBundle {
  const b = bundle(live, {
    'index.njk': '<!doctype html><html><head><link href="./style.css"></head><body>x</body></html>',
  });
  b.meta.stylePath = `${OWNER}/team`;
  return b;
}

interface FeedStub {
  current: () => { context: typeof ctx };
  read: (since: number | null) => { body: string | null; dataVersion: number };
}

function feedStub(): FeedStub {
  return {
    current: () => ({ context: ctx }),
    read: (since) =>
      since === 5 ? { body: null, dataVersion: 5 } : { body: '{"dataVersion":5}', dataVersion: 5 },
  };
}

function router(
  opts: {
    ready?: boolean;
    b?: OverlayBundle;
    style?: StyleBundle;
    feed?: FeedStub | null;
    previews?: PreviewStore;
    exposed?: readonly ExposedMetric[];
  } = {},
) {
  const b = opts.b ?? bundle();
  const st = opts.style ?? style();
  const feed = opts.feed === undefined ? feedStub() : opts.feed;
  const logger = { warn: stub(), info: stub(), error: stub() } as unknown as NamespacedLogger;
  return createOverlayRouter({
    charts: {
      render: async (kind, query, viewer) => `<svg>${kind}|${query.metric}|${viewer.ownerId}</svg>`,
    },
    store: () =>
      ({
        ready: opts.ready ?? true,
        get: (p: string) => (p === PATH ? b : undefined),
        serve: (p: string, k: string) => (p === PATH && k === KEY ? b : null),
        keyHolder: (k: string) => (k === KEY ? HOLDER : null),
        getStyle: (p: string | null) => (p === `${OWNER}/team` ? st : undefined),
      }) as never,
    renderer: new OverlayRenderer(),
    // The key holder's live session; any other user has none.
    feedFor: async (userId: number | null, ownerId: number | null) => {
      fed.push([userId, ownerId]);
      return (userId === HOLDER ? feed : null) as unknown as OverlayDataFeed | null;
    },
    previews: opts.previews ?? new PreviewStore(),
    metricsList: async (ownerId: number | null) => {
      listed.push(ownerId);
      return opts.exposed ?? [];
    },
    assets: ASSETS,
    logger,
  }) as unknown as RequestHandler;
}

/** The user the URL key belongs to. */
const HOLDER = 7;
/** Who asked for a feed (key holder, owner), and whose metric list sample data read. */
let fed: Array<[number | null, number | null]> = [];
let listed: Array<number | null> = [];
beforeEach(() => {
  fed = [];
  listed = [];
});

const get = (r: RequestHandler, url: string, headers?: Record<string, string>) =>
  callRouterRaw(r, {}, 'GET', url, { headers });

describe('createOverlayRouter', () => {
  afterEach(() => {
    restore();
  });

  describe('redirects', () => {
    it(`should redirect to the trailing-slash URL when the slash is missing ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}`);

      expect(res.status).to.equal(301);
      expect(res.headers.location).to.equal(`/o${BASE}/`);
    });

    it(`should keep the query string when redirecting ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}?source=sample`);

      expect(res.headers.location).to.equal(`/o${BASE}/?source=sample`);
    });

    it(`should answer 404 for an invalid slug without the slash ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `/${OWNER}/Bad_Slug/${KEY}`);

      expect(res.status).to.equal(404);
    });
  });

  describe('pages', () => {
    it(`should render a live overlay with the context ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.status).to.equal(200);
      expect(res.body).to.contain('Alex Rivera');
    });

    it(`should inject the runtime into a live overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.body).to.contain(
        `/o/_runtime.js?base=${encodeURIComponent(`/o${BASE}/`)}&amp;poll=750`,
      );
    });

    it(`should send the CSP with a page ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.headers['content-security-policy']).to.contain("default-src 'self'");
    });

    it(`should send CORS with a page ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.headers['access-control-allow-origin']).to.equal('*');
    });

    it(`should render a non-live overlay without the runtime ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: bundle(false) }), `${BASE}/`);

      expect(res.body).to.not.contain('_runtime.js');
    });

    it(`should point the runtime at the sample feed when rendering ?source=sample ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/?source=sample`);

      expect(res.body).to.contain(`data=${encodeURIComponent(`/o${BASE}/_data?source=sample`)}`);
    });

    it(`should render ?source=sample with the exposed metrics ${TestTypes.ORCHESTRATION}`, async () => {
      const b = bundle(false, { 'index.njk': '{% if metrics.avg_lap %}has-avg-lap{% endif %}' });

      const res = await get(router({ b, exposed: [AVG_LAP] }), `${BASE}/?source=sample`);

      expect(res.body).to.contain('has-avg-lap');
    });

    it(`should render ?source=sample when the pipeline has not started ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ feed: null }), `${BASE}/?source=sample`);

      expect(res.status).to.equal(200);
    });

    it(`should answer 404 for an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `/${OWNER}/other/${KEY}/`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 503 while storage is loading ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ ready: false }), `${BASE}/`);

      expect(res.status).to.equal(503);
      expect(res.body).to.contain('Overlays are loading');
    });

    it(`should render sample data when the key holder has no live session ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ feed: null }), `${BASE}/`);

      expect(res.status).to.equal(200);
    });

    it(`should answer 500 naming the file when the template fails ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(
        router({ b: bundle(true, { 'index.njk': '{{ x | nope }}' }) }),
        `${BASE}/`,
      );

      expect(res.status).to.equal(500);
      expect(JSON.parse(decodeURIComponent(res.headers['x-overlay-error']))).to.include({
        file: 'index.njk',
      });
    });

    it(`should inject the attached style ahead of a live overlay's CSS ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled(true) }), `${BASE}/`);

      expect(res.body).to.match(
        new RegExp(
          `<head><link rel="stylesheet" href="${escape(`/o${BASE}/_style/style.css`)}\\?v=[0-9a-f]{16}" data-iengineer-style><link href="./style.css">`,
        ),
      );
    });

    it(`should inject the attached style ahead of a non-live overlay's CSS ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled(false) }), `${BASE}/`);

      expect(res.body).to.match(
        new RegExp(
          `<head><link rel="stylesheet" href="${escape(`/o${BASE}/_style/style.css`)}\\?v=[0-9a-f]{16}" data-iengineer-style><link href="./style.css">`,
        ),
      );
    });

    it(`should inject no style when none is attached ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.body).to.not.contain('data-iengineer-style');
    });

    it(`should serve without the style when the attached style is missing ${TestTypes.ORCHESTRATION}`, async () => {
      const b = styled();
      b.meta.stylePath = `${OWNER}/gone`;
      const res = await get(router({ b }), `${BASE}/`);

      expect(res.status).to.equal(200);
      expect(res.body).to.not.contain('data-iengineer-style');
    });
  });

  describe('charts', () => {
    it(`should draw a chart at the overlay's keyed URL, cacheable by that URL ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_chart/compare.svg?metric=stint_avg`);

      expect(res.status).to.equal(200);
      expect(String(res.body)).to.include('<svg>compare|stint_avg|');
      expect(res.headers['content-type']).to.contain('image/svg+xml');
      expect(res.headers['cache-control']).to.equal('private, max-age=86400');
      expect(res.headers['content-security-policy']).to.equal("default-src 'none'");
    });

    it(`should draw no chart for a wrong key ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `/${OWNER}/other/${KEY}/_chart/compare.svg`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 for an unknown kind of chart ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_chart/pie.svg`);

      expect(res.status).to.equal(404);
    });
  });

  describe('overlay files', () => {
    it(`should serve a file with its content type ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/style.css`);

      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.equal('text/css; charset=utf-8');
      expect(res.body).to.equal('b{}');
    });

    it(`should serve a file with its ETag ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/style.css`);

      expect(res.headers.etag).to.equal('"e-style.css"');
    });

    it(`should answer 304 when If-None-Match matches ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/style.css`, { 'If-None-Match': '"e-style.css"' });

      expect(res.status).to.equal(304);
    });

    it(`should never serve a raw template ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/index.njk`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 for a missing file ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/missing.css`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 for a path that climbs out of the overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/a/%2E%2E/style.css`);

      expect(res.status).to.equal(404);
    });

    it(`should send CORS with a file ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/style.css`);

      expect(res.headers['access-control-allow-origin']).to.equal('*');
    });
  });

  describe('system files', () => {
    it(`should serve the runtime ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/_runtime.js');

      expect(res.body).to.equal('/*runtime*/');
      expect(res.headers['content-type']).to.equal('text/javascript; charset=utf-8');
    });

    it(`should serve the filters ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/_filters.js');

      expect(res.body).to.equal('/*filters*/');
    });

    it(`should serve the Nunjucks runtime ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/_vendor/nunjucks-slim.min.js');

      expect(res.body).to.equal('/*nj*/');
    });

    it(`should serve idiomorph ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/_vendor/idiomorph.js');

      expect(res.body).to.equal('/*morph*/');
    });

    it(`should serve the precompiled templates ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_template.js`);

      expect(res.body).to.contain('nunjucksPrecompiled');
    });

    it(`should serve the overlay's version ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_version`);

      expect((res.body as { rev: string }).rev)
        .to.be.a('string')
        .with.length(16);
    });
  });

  describe('previews', () => {
    let previews: PreviewStore;

    beforeEach(() => {
      previews = new PreviewStore();
    });

    it(`should render unsaved buffers over the saved overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({
        path: PATH,
        buffers: { 'index.njk': '<html><body>draft {{ player.name }}</body></html>' },
      });

      const res = await get(router({ previews }), `/_preview/${s.id}/`);

      expect(res.status).to.equal(200);
      expect(res.body).to.contain('draft Alex Rivera');
    });

    it(`should point the runtime at the preview's base ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/`);

      expect(res.body).to.contain(`base=%2Fo%2F_preview%2F${s.id}%2F`);
    });

    it(`should send the CSP with a preview page ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/`);

      expect(res.headers['content-security-policy']).to.contain("default-src 'self'");
    });

    it(`should serve the preview's templates precompiled ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/_template.js`);

      expect(res.body).to.contain('nunjucksPrecompiled');
    });

    it(`should serve a file buffer with a per-revision etag ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: { 'style.css': 'i{}' } });

      const res = await get(router({ previews }), `/_preview/${s.id}/style.css`);

      expect(res.body).to.equal('i{}');
      expect(res.headers.etag).to.equal('"p1-3"');
    });

    it(`should serve a saved file that has no buffer ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/style.css`);

      expect(res.headers.etag).to.equal('"e-style.css"');
    });

    it(`should serve style buffers over the saved style ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({
        path: PATH,
        buffers: {},
        style: { path: `${OWNER}/team`, buffers: { 'style.css': 'draft{}' } },
      });

      const res = await get(router({ previews }), `/_preview/${s.id}/_style/style.css`);

      expect(res.body).to.equal('draft{}');
    });

    it(`should inject the effective style into a preview page ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({
        path: PATH,
        buffers: {},
        style: { path: `${OWNER}/team`, buffers: {} },
      });

      const res = await get(router({ previews, b: styled() }), `/_preview/${s.id}/`);

      expect(res.body).to.contain(
        `href="/o/_preview/${s.id}/_style/style.css?v=1" data-iengineer-style`,
      );
    });

    it(`should answer 404 for an unknown preview id ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ previews }), '/_preview/0123456789abcdef/');

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 for a malformed preview id ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ previews }), '/_preview/nope/');

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 when the preview's overlay is gone ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: `${OWNER}/deleted`, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/`);

      expect(res.status).to.equal(404);
    });

    it(`should send CORS with a preview file ${TestTypes.ORCHESTRATION}`, async () => {
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/style.css`);

      expect(res.headers['access-control-allow-origin']).to.equal('*');
    });
  });

  describe('data feed', () => {
    it(`should answer 200 with the feed body when there is no cursor ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data`);

      expect(res.status).to.equal(200);
      expect(res.body).to.equal('{"dataVersion":5}');
    });

    it(`should answer 204 when the cursor is current ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data?since=5`);

      expect(res.status).to.equal(204);
    });

    it(`should ignore a cursor that is not a number ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data?since=abc`);

      expect(res.status).to.equal(200);
    });

    it(`should send no-store with the feed ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data`);

      expect(res.headers['cache-control']).to.equal('no-store');
    });

    it(`should send CORS with the feed ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data`);

      expect(res.headers['access-control-allow-origin']).to.equal('*');
    });

    it(`should answer sample data for ?source=sample ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ feed: null }), `${BASE}/_data?source=sample`);

      expect(res.status).to.equal(200);
      expect(JSON.parse(res.body as string)).to.have.keys('dataVersion', 'data');
    });

    it(`should give the sample feed a value for each exposed metric ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ exposed: [AVG_LAP] }), `${BASE}/_data?source=sample`);

      expect(JSON.parse(res.body as string).data.metrics).to.have.property('avg_lap');
    });

    it(`should read the key holder's feed with the overlay owner's metrics ${TestTypes.ORCHESTRATION}`, async () => {
      const b = bundle();
      b.grants = grants({ id: 3, displayName: 'Ana' });

      await get(router({ b }), `${BASE}/_data`);

      expect(fed).to.deep.equal([[HOLDER, 3]]);
    });

    it(`should give sample data the overlay owner's metrics ${TestTypes.ORCHESTRATION}`, async () => {
      const b = bundle();
      b.grants = grants({ id: 3, displayName: 'Ana' });

      await get(router({ b, feed: null }), `${BASE}/_data`);

      expect(listed).to.deep.equal([3]);
    });

    it(`should give the sample feed no metrics when none is exposed ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data?source=sample`);

      expect(JSON.parse(res.body as string).data.metrics).to.deep.equal({});
    });

    it(`should answer sample data when the key holder has no live session ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ feed: null }), `${BASE}/_data`);

      expect(res.status).to.equal(200);
      expect(JSON.parse(res.body as string).data.meta).to.include({ sessionActive: true });
    });
  });

  describe('style files', () => {
    it(`should serve a style file with its content type ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled() }), `${BASE}/_style/style.css`);

      expect(res.status).to.equal(200);
      expect(res.headers['content-type']).to.equal('text/css; charset=utf-8');
    });

    it(`should send CORS with a style file ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled() }), `${BASE}/_style/style.css`);

      expect(res.headers['access-control-allow-origin']).to.equal('*');
    });

    it(`should answer 304 when a style file's ETag matches ${TestTypes.ORCHESTRATION}`, async () => {
      const first = await get(router({ b: styled() }), `${BASE}/_style/style.css`);
      const res = await get(router({ b: styled() }), `${BASE}/_style/style.css`, {
        'If-None-Match': first.headers.etag,
      });

      expect(res.status).to.equal(304);
    });

    it(`should serve a nested style file with its content type ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled() }), `${BASE}/_style/fonts/brand.woff2`);

      expect(res.headers['content-type']).to.equal('font/woff2');
    });

    it(`should answer 404 for a missing style file ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled() }), `${BASE}/_style/missing.css`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 404 for an unknown style ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_style/style.css`);

      expect(res.status).to.equal(404);
    });

    it(`should answer 503 for a style file while storage is loading ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ ready: false, b: styled() }), `${BASE}/_style/style.css`);

      expect(res.status).to.equal(503);
    });
  });

  describe('keyed URLs', () => {
    const notFoundBody = async (url: string) => (await get(router(), url)).body;
    const OTHER_KEY = 'X'.repeat(22);

    it(`should answer the same 404 page for a wrong key, owner, slug or malformed key ${TestTypes.ORCHESTRATION}`, async () => {
      const bodies = await Promise.all(
        [
          `/${OWNER}/demo/${OTHER_KEY}/`,
          `/fedcba9876543210/demo/${KEY}/`,
          `/${OWNER}/other/${KEY}/`,
          `/${OWNER}/demo/short/`,
          `/NOTHEX0000000000/demo/${KEY}/`,
        ].map(notFoundBody),
      );

      expect(new Set(bodies).size).to.equal(1);
      expect(bodies[0]).to.contain('Overlay not found');
    });

    it(`should answer 404 to a wrong key on every sub-route ${TestTypes.ORCHESTRATION}`, async () => {
      const statuses = await Promise.all(
        ['_template.js', '_version', '_data', '_style/style.css', 'style.css'].map(
          async (sub) =>
            (await get(router({ b: styled() }), `/${OWNER}/demo/${OTHER_KEY}/${sub}`)).status,
        ),
      );

      expect(statuses).to.deep.equal([404, 404, 404, 404, 404]);
    });

    it(`should keep the key out of the 404 page ${TestTypes.ORCHESTRATION}`, async () => {
      expect(await notFoundBody(`/${OWNER}/demo/${OTHER_KEY}/`)).to.not.contain(OTHER_KEY);
    });

    it(`should send no Referer from an overlay page ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/`);

      expect(res.headers['referrer-policy']).to.equal('no-referrer');
    });

    it(`should serve the attached style's files under the key ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router({ b: styled() }), `${BASE}/_style/fonts/brand.woff2`);

      expect(res.status).to.equal(200);
    });

    it(`should serve the data feed under the key ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), `${BASE}/_data`);

      expect(res.body).to.equal('{"dataVersion":5}');
    });

    for (const old of ['/demo/', '/demo', '/_data', '/_styles/team/style.css', '/', '/a/b/c/d/e']) {
      it(`should answer an old or unknown URL (${old}) with the Overlay not found page ${TestTypes.ORCHESTRATION}`, async () => {
        const res = await get(router(), old);

        expect(res.status).to.equal(404);
        expect(res.body).to.equal(await notFoundBody(`/${OWNER}/demo/${OTHER_KEY}/`));
      });
    }

    it(`should show Overlay not found as a card on a transparent page ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/demo/');

      expect(res.headers['content-type']).to.contain('text/html');
      expect(res.body).to.contain('html,body{margin:0;background:transparent}');
      expect(res.body).to.match(
        /<div class="plate" data-tone="normal"><h1>Overlay not found<\/h1><p>/,
      );
    });

    it(`should send the CSP and no Referer with the Overlay not found page ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/demo/');

      expect(res.headers['content-security-policy']).to.contain("default-src 'self'");
      expect(res.headers['referrer-policy']).to.equal('no-referrer');
    });

    it(`should mark a template error card as danger ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(
        router({ b: bundle(true, { 'index.njk': '{{ x | nope }}' }) }),
        `${BASE}/`,
      );

      expect(res.body).to.contain(
        '<div class="plate" data-tone="danger"><h1>Overlay template error</h1>',
      );
    });

    it(`should serve a preview's data feed ${TestTypes.ORCHESTRATION}`, async () => {
      const previews = new PreviewStore();
      const s = previews.put({ path: PATH, buffers: {} });

      const res = await get(router({ previews }), `/_preview/${s.id}/_data?source=sample`);

      expect(res.status).to.equal(200);
    });

    it(`should answer 404 for an unknown preview's data feed ${TestTypes.ORCHESTRATION}`, async () => {
      const res = await get(router(), '/_preview/0123456789abcdef/_data');

      expect(res.status).to.equal(404);
    });
  });
});

describe('bundleRev', () => {
  it(`should change when a style file changes ${TestTypes.UNIT}`, () => {
    const b = styled();

    expect(bundleRev(b, style('i{}'))).to.not.equal(bundleRev(b, style('b{}')));
  });

  it(`should change when a style is attached ${TestTypes.UNIT}`, () => {
    const plain = bundle();

    expect(bundleRev(plain)).to.not.equal(bundleRev(plain, style()));
  });
});

describe('served files', () => {
  it(`should sandbox a file opened by itself, so an SVG cannot use the sign-in ${TestTypes.ORCHESTRATION}`, async () => {
    const b = bundle(true, { 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' });

    const res = await get(router({ b }), `${BASE}/logo.svg`);

    expect(res.headers['content-security-policy']).to.equal('sandbox allow-scripts');
  });
});

describe('overlayCsp', () => {
  it(`should give overlay pages an origin of their own ${TestTypes.UNIT}`, () => {
    expect(overlayCsp().split('; ')).to.include('sandbox allow-scripts');
    expect(overlayCsp()).not.to.include('allow-same-origin');
  });

  it(`should add sources to an existing directive ${TestTypes.UNIT}`, () => {
    expect(overlayCsp('connect-src https://api.example.com')).to.contain(
      "connect-src 'self' https://api.example.com",
    );
  });

  it(`should add a new directive ${TestTypes.UNIT}`, () => {
    expect(overlayCsp("frame-src 'none'")).to.contain("frame-src 'none'");
  });

  it(`should return the base policy without extra sources ${TestTypes.UNIT}`, () => {
    expect(overlayCsp()).to.equal(
      "sandbox allow-scripts; default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' https: data:; connect-src 'self'",
    );
  });
});

describe('pathFrom', () => {
  it(`should join wildcard segments with slashes ${TestTypes.UNIT}`, () => {
    expect(pathFrom(['fonts', 'brand.woff2'])).to.equal('fonts/brand.woff2');
  });

  it(`should decode an encoded segment ${TestTypes.UNIT}`, () => {
    expect(pathFrom(['a%20b.css'])).to.equal('a b.css');
  });

  it(`should return an empty path when a segment does not decode ${TestTypes.UNIT}`, () => {
    expect(pathFrom(['%E0%A4%A'])).to.equal('');
  });

  it(`should return an empty path for undefined ${TestTypes.UNIT}`, () => {
    expect(pathFrom(undefined)).to.equal('');
  });
});
