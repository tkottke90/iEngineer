import { expect } from 'chai';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { grants } from '../../test/helpers/grants.js';
import { asUser, callRouter, refuseUser } from '../../test/helpers/router-harness.js';
import { OverlayError, kindOf } from '../entities/overlays/files.js';
import { OverlayRenderer } from '../entities/overlays/render.js';
import { PreviewStore } from '../entities/overlays/previews.js';
import type { ExposedMetric } from '../entities/overlays/metrics/types.js';
import type {
  OverlayBundle,
  OverlayFile,
  OverlayRecord,
  StyleBundle,
} from '../entities/overlays/store.js';
import { MAX_UPLOAD_BYTES } from './overlay-upload.js';
import { createOverlayEditorRouter, createStyleEditorRouter } from './overlay-editor.js';
import { ApiConfig } from '../types/config.js';

const file = (path: string, text: string): OverlayFile => ({
  path,
  content: Buffer.from(text),
  contentType: kindOf(path)!.contentType,
  size: text.length,
  etag: `e-${path}`,
  updatedAt: 0,
});

// Ana's items, at the paths the routes take (Docs/Specs/overlay-public-urls.md).
const O = 'a000000000000003';
const TAG_PATH = `${O}/tag`;
const TEAM_PATH = `${O}/team`;

const META: OverlayRecord = {
  id: 1,
  slug: 'tag',
  path: TAG_PATH,
  name: 'Tag',
  width: null,
  height: null,
  pollMs: 1000,
  live: true,
  stylePath: null,
  createdAt: 0,
  updatedAt: 0,
};
const STYLE_META = {
  id: 9,
  slug: 'team',
  path: TEAM_PATH,
  name: 'Team',
  createdAt: 0,
  updatedAt: 0,
};

const ANA = { id: 3, displayName: 'Ana', publicId: O };
const BEN = { id: 4, displayName: 'Ben', publicId: 'b000000000000004' };
const AS_ANA = asUser({ ...ANA, groups: ['crew'] });
const AS_BEN = asUser({ ...BEN, groups: ['pit'] });
const AS_CAL = asUser({ id: 5, displayName: 'Cal', groups: [] });
/** Ana owns; Ben views by user; group "pit" also views. */
const SHARED = () => grants(ANA, { users: [BEN], groups: ['pit'] });
/** What Ana, the owner, sees of an item shared as SHARED. */
const OWNER_VIEW = { owner: ANA, access: 'owner', viewers: { users: [BEN], groups: ['pit'] } };

const TAG: OverlayBundle = {
  meta: META,
  files: new Map([
    ['index.njk', file('index.njk', '<p>{{ player.name }}</p>')],
    ['style.css', file('style.css', 'b{}')],
  ]),
  grants: SHARED(),
  styleId: null,
};
const TEAM: StyleBundle = {
  meta: STYLE_META,
  files: new Map([['style.css', file('style.css', 'i{}')]]),
  grants: SHARED(),
};

type StoreStub = Record<string, SinonStub>;

/** A config whose `api` section is the default plus `api`. */
const configWith = (api: Record<string, unknown>) => ({
  getSection: (_name: string, schema: typeof ApiConfig) =>
    schema.parse({ port: 3000, host: '0.0.0.0', ...api }),
});

function storeStub(): StoreStub {
  const notFound = () => new OverlayError('not_found', 'nope');
  return {
    list: stub().returns([META]),
    get: stub().callsFake((s: string) => (s === TAG_PATH ? TAG : undefined)),
    require: stub().callsFake((s: string) => {
      if (s !== TAG_PATH) throw notFound();
      return TAG;
    }),
    listStyles: stub().returns([STYLE_META]),
    getStyle: stub().callsFake((s: string | null) => (s === TEAM_PATH ? TEAM : undefined)),
    requireStyle: stub().callsFake((s: string) => {
      if (s !== TEAM_PATH) throw notFound();
      return TEAM;
    }),
    overlaysUsing: stub().returns([]),
    grantsOf: stub().callsFake((s: string) => {
      if (s !== TAG_PATH) throw notFound();
      return TAG.grants;
    }),
    styleGrantsOf: stub().callsFake((s: string) => {
      if (s !== TEAM_PATH) throw notFound();
      return TEAM.grants;
    }),
    setViewers: stub().resolves(),
    ensureKey: stub().resolves('K'.repeat(22)),
    resetKey: stub().resolves('N'.repeat(22)),
    create: stub().resolves(META),
    duplicate: stub().resolves(META),
    updateSettings: stub().resolves(META),
    delete: stub().resolves(),
    saveFile: stub().resolves(file('style.css', 'b{}')),
    renameFile: stub().resolves(),
    deleteFile: stub().resolves(),
    createStyle: stub().resolves(STYLE_META),
    duplicateStyle: stub().resolves(STYLE_META),
    updateStyle: stub().resolves(STYLE_META),
    deleteStyle: stub().resolves(),
    saveStyleFile: stub().resolves(file('style.css', 'i{}')),
    renameStyleFile: stub().resolves(),
    deleteStyleFile: stub().resolves(),
  };
}

describe('overlay editor routers', () => {
  let store: StoreStub;
  let requireStore: SinonStub;
  let previews: PreviewStore;
  let exposed: ExposedMetric[];
  let liveFeed: SinonStub;
  let metricsList: SinonStub;
  let app: Record<string, unknown>;
  let upload: SinonStub;
  let uploaded: { files: Array<{ originalname: string; buffer: Buffer }>; dir?: string };

  beforeEach(() => {
    TAG.meta = META;
    TAG.grants = SHARED();
    TEAM.grants = SHARED();
    store = storeStub();
    requireStore = stub().returns(store);
    previews = new PreviewStore();
    exposed = [];
    liveFeed = stub().resolves({ read: () => ({ body: '{"dataVersion":1}', dataVersion: 1 }) });
    metricsList = stub().callsFake(async () => exposed);
    app = {
      overlays: {
        requireStore,
        previews,
        renderer: new OverlayRenderer(),
        metricsList,
        // The signed-in user's live session feed.
        liveFeed,
      },
      config: configWith({}),
    };
    uploaded = { files: [{ originalname: 'logo.svg', buffer: Buffer.from('<svg/>') }] };
    upload = stub().callsFake((req: Request, _res: Response, next: NextFunction) => {
      (req as unknown as { files: unknown }).files = uploaded.files;
      req.body = uploaded.dir === undefined ? {} : { dir: uploaded.dir };
      next();
    });
  });

  afterEach(() => {
    restore();
  });

  const overlays = (requireUser: RequestHandler = AS_ANA) =>
    createOverlayEditorRouter({
      requireUser,
      upload: upload as unknown as RequestHandler,
    }) as unknown as RequestHandler;
  const styles = (requireUser: RequestHandler = AS_ANA) =>
    createStyleEditorRouter({
      requireUser,
      upload: upload as unknown as RequestHandler,
    }) as unknown as RequestHandler;

  describe('guards', () => {
    it(`should answer 401 and touch no store when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(refuseUser), app, 'GET', '/');

      expect(result.status).to.equal(401);
      assert.notCalled(requireStore);
    });

    it(`should answer 401 on the style router when requireUser refuses ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(refuseUser), app, 'GET', '/');

      expect(result.status).to.equal(401);
    });

    it(`should answer 503 while the store is loading ${TestTypes.ORCHESTRATION}`, async () => {
      requireStore.throws(
        new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)'),
      );

      const result = await callRouter(overlays(), app, 'GET', '/');

      expect(result).to.deep.equal({
        status: 503,
        body: {
          message: 'Overlay storage is not available (is PostgreSQL up?)',
          details: { code: 'unavailable' },
        },
      });
    });

    it(`should answer 400 for a body of the wrong type before the store ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}`, {
        body: { pollMs: 'fast' },
      });

      expect(result.status).to.equal(400);
      expect(result.body).to.deep.include({ details: { code: 'invalid' } });
      assert.notCalled(store.updateSettings);
    });

    it(`should answer 400 for a missing body field before the store ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/', { body: { slug: 'tag' } });

      expect(result.status).to.equal(400);
      assert.notCalled(store.create);
    });

    it(`should answer 409 with the code when the store reports a conflict ${TestTypes.ORCHESTRATION}`, async () => {
      store.saveFile.rejects(new OverlayError('conflict', 'style.css changed since you opened it'));

      const result = await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/style.css`, {
        body: { content: 'x', expectedEtag: 'old' },
      });

      expect(result).to.deep.equal({
        status: 409,
        body: { message: 'style.css changed since you opened it', details: { code: 'conflict' } },
      });
    });
  });

  describe('/api/v1/overlays', () => {
    it(`should list overlays ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', '/');

      expect(result.status).to.equal(200);
      expect(
        (result.body as { overlays: Array<{ path: string }> }).overlays.map((o) => o.path),
      ).to.deep.equal([TAG_PATH]);
    });

    it(`should create an overlay with null sizes by default ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/', {
        body: { slug: 'tag', name: 'Tag', extra: 1 },
      });

      expect(result).to.deep.equal({ status: 201, body: { ...META, ...OWNER_VIEW } });
      assert.calledOnceWithExactly(store.create, {
        slug: 'tag',
        name: 'Tag',
        width: null,
        height: null,
        owner: ANA,
      });
    });

    it(`should answer an overlay's editor data ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', `/${TAG_PATH}`);
      const body = result.body as {
        meta: unknown;
        files: Array<{ path: string }>;
        styles: unknown;
      };

      expect(body.meta).to.deep.equal({ ...META, ...OWNER_VIEW });
      expect(body.files.map((f) => f.path)).to.deep.equal(['index.njk', 'style.css']);
      expect(body.styles).to.deep.equal([
        { path: TEAM_PATH, name: 'Team', owner: ANA, access: 'owner' },
      ]);
    });

    it(`should answer 404 for an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', `/${O}/nope`);

      expect(result.status).to.equal(404);
    });

    it(`should update settings with only the known fields ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}`, {
        body: { pollMs: 500, live: false, stylePath: null, width: null, bogus: true },
      });

      assert.calledOnceWithExactly(store.updateSettings, TAG_PATH, {
        pollMs: 500,
        live: false,
        stylePath: null,
        width: null,
      });
    });

    it(`should delete an overlay with 204 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'DELETE', `/${TAG_PATH}`);

      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(store.delete, TAG_PATH);
    });

    it(`should duplicate an overlay with 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/duplicate`, {
        body: { newSlug: 'tag-2', newName: 'Tag copy' },
      });

      expect(result.status).to.equal(201);
      assert.calledOnceWithExactly(store.duplicate, TAG_PATH, 'tag-2', 'Tag copy', ANA);
    });

    it(`should list an overlay's files ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', `/${TAG_PATH}/files`);

      expect((result.body as Array<{ path: string }>).map((f) => f.path)).to.deep.equal([
        'index.njk',
        'style.css',
      ]);
    });

    it(`should save a file with the etag the editor saw ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/style.css`, {
        body: { content: 'b{}', expectedEtag: 'e1' },
      });

      assert.calledOnceWithExactly(
        store.saveFile,
        TAG_PATH,
        'style.css',
        match((b: Buffer) => b.toString() === 'b{}'),
        'e1',
      );
    });

    it(`should save a new file with a null etag ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/a.css`, {
        body: { content: '', expectedEtag: null },
      });

      assert.calledOnceWithExactly(
        store.saveFile,
        TAG_PATH,
        'a.css',
        match.instanceOf(Buffer),
        null,
      );
    });

    it(`should skip the etag guard when forced ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/style.css`, {
        body: { content: 'b{}', expectedEtag: 'e1', force: true },
      });

      assert.calledOnceWithExactly(
        store.saveFile,
        TAG_PATH,
        'style.css',
        match.instanceOf(Buffer),
        undefined,
      );
    });

    it(`should answer the saved file ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/style.css`, {
        body: { content: 'b{}', expectedEtag: 'e1' },
      });

      expect(result.body).to.deep.include({ path: 'style.css', etag: 'e-style.css', text: true });
    });

    it(`should decode a nested file path ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/files/css/main%20file.css`, {
        body: { content: '', expectedEtag: null },
      });

      assert.calledWith(store.saveFile, TAG_PATH, 'css/main file.css');
    });

    it(`should rename a file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}/files/style.css`, {
        body: { to: 'css/main.css' },
      });

      assert.calledOnceWithExactly(store.renameFile, TAG_PATH, 'style.css', 'css/main.css');
    });

    it(`should delete a file and answer the remaining files ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'DELETE', `/${TAG_PATH}/files/style.css`);

      expect(result.status).to.equal(200);
      assert.calledOnceWithExactly(store.deleteFile, TAG_PATH, 'style.css');
    });
  });

  describe('/api/v1/styles', () => {
    it(`should list styles ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'GET', '/');

      expect(
        (result.body as { styles: Array<{ path: string }> }).styles.map((s) => s.path),
      ).to.deep.equal([TEAM_PATH]);
    });

    it(`should create a style with 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', '/', {
        body: { slug: 'team', name: 'Team' },
      });

      expect(result).to.deep.equal({ status: 201, body: { ...STYLE_META, ...OWNER_VIEW } });
      assert.calledOnceWithExactly(store.createStyle, { slug: 'team', name: 'Team', owner: ANA });
    });

    it(`should answer a style's editor data ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'GET', `/${TEAM_PATH}`);
      const body = result.body as {
        meta: unknown;
        files: Array<{ path: string }>;
        overlays: Array<{ path: string }>;
      };

      expect(body.meta).to.deep.equal({ ...STYLE_META, ...OWNER_VIEW });
      expect(body.files.map((f) => f.path)).to.deep.equal(['style.css']);
      expect(body.overlays.map((o) => o.path)).to.deep.equal([TAG_PATH]);
    });

    it(`should update a style ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PATCH', `/${TEAM_PATH}`, { body: { name: 'Crew' } });

      assert.calledOnceWithExactly(store.updateStyle, TEAM_PATH, { name: 'Crew' });
    });

    it(`should delete a style with 204 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'DELETE', `/${TEAM_PATH}`);

      expect(result.status).to.equal(204);
    });

    it(`should answer 409 in_use when the style is attached ${TestTypes.ORCHESTRATION}`, async () => {
      store.deleteStyle.rejects(new OverlayError('in_use', 'The style is used by Tag'));

      const result = await callRouter(styles(), app, 'DELETE', `/${TEAM_PATH}`);

      expect(result).to.deep.equal({
        status: 409,
        body: { message: 'The style is used by Tag', details: { code: 'in_use' } },
      });
    });

    it(`should duplicate a style ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'POST', `/${TEAM_PATH}/duplicate`, {
        body: { newSlug: 'team-2', newName: 'Team copy' },
      });

      assert.calledOnceWithExactly(store.duplicateStyle, TEAM_PATH, 'team-2', 'Team copy', ANA);
    });

    it(`should save a style file through the style store method ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PUT', `/${TEAM_PATH}/files/style.css`, {
        body: { content: 'i{}', expectedEtag: 'e1' },
      });

      assert.calledOnceWithExactly(
        store.saveStyleFile,
        TEAM_PATH,
        'style.css',
        match.instanceOf(Buffer),
        'e1',
      );
    });

    it(`should rename a style file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PATCH', `/${TEAM_PATH}/files/a.svg`, {
        body: { to: 'b.svg' },
      });

      assert.calledOnceWithExactly(store.renameStyleFile, TEAM_PATH, 'a.svg', 'b.svg');
    });

    it(`should delete a style file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'DELETE', `/${TEAM_PATH}/files/a.svg`);

      assert.calledOnceWithExactly(store.deleteStyleFile, TEAM_PATH, 'a.svg');
    });
  });

  describe('previews', () => {
    it(`should answer a preview url with no error for a template that renders ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: { 'index.njk': '<b>{{ player.name }}</b>' } },
      });
      const body = result.body as { id: string; url: string; error: unknown };

      expect(result.status).to.equal(200);
      expect(body.url).to.equal(`/o/_preview/${body.id}/`);
      expect(body.error).to.equal(null);
    });

    it(`should keep the session's buffers for the preview routes ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: { 'style.css': 'draft{}' } },
      });

      expect(
        previews
          .get((result.body as { id: string }).id)
          ?.buffers.get('style.css')
          ?.toString(),
      ).to.equal('draft{}');
    });

    it(`should answer 200 with the template error's file ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: { 'index.njk': '{{ x | nope }}' } },
      });

      expect(result.status).to.equal(200);
      expect((result.body as { error: { file: string } }).error.file).to.equal('index.njk');
    });

    it(`should keep the id when the editor passes a live previewId ${TestTypes.ORCHESTRATION}`, async () => {
      const first = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: {} },
      });
      const id = (first.body as { id: string }).id;

      const second = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: {}, previewId: id },
      });

      expect((second.body as { id: string }).id).to.equal(id);
    });

    it(`should check the preview against sample values of the exposed metrics ${TestTypes.ORCHESTRATION}`, async () => {
      exposed = [
        {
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
        },
      ];

      const render = stub(
        (app.overlays as { renderer: OverlayRenderer }).renderer,
        'render',
      ).resolves('');

      await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, { body: { buffers: {} } });

      expect(render.firstCall.args[1].metrics).to.have.property('avg_lap');
    });

    it(`should answer 404 when previewing an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${O}/nope/preview`, {
        body: { buffers: {} },
      });

      expect(result.status).to.equal(404);
    });

    it(`should answer 400 when a buffer path climbs out of the overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/preview`, {
        body: { buffers: { '../x.njk': 'x' } },
      });

      expect(result.status).to.equal(400);
    });

    it(`should preview a style's buffers on the chosen overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', `/${TEAM_PATH}/preview`, {
        body: { overlay: TAG_PATH, buffers: { 'style.css': 'draft{}' } },
      });
      const session = previews.get((result.body as { id: string }).id);

      expect(session?.path).to.equal(TAG_PATH);
      expect(session?.style?.path).to.equal(TEAM_PATH);
      expect(session?.style?.buffers.get('style.css')?.toString()).to.equal('draft{}');
    });

    it(`should answer 404 when previewing a style on an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', `/${TEAM_PATH}/preview`, {
        body: { overlay: `${O}/nope`, buffers: {} },
      });

      expect(result.status).to.equal(404);
    });
  });

  describe('uploads', () => {
    it(`should save each uploaded file without an etag guard and list it ${TestTypes.ORCHESTRATION}`, async () => {
      store.saveFile.resolves({ path: 'logo.svg', size: 6, etag: 'e-logo' });

      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      expect(result).to.deep.equal({
        status: 200,
        body: { saved: [{ path: 'logo.svg', size: 6, etag: 'e-logo' }] },
      });
      assert.calledOnceWithExactly(
        store.saveFile,
        TAG_PATH,
        'logo.svg',
        uploaded.files[0].buffer,
        undefined,
      );
    });

    it(`should put files under dir with its slashes trimmed ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.dir = '/img/icons/';

      await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      assert.calledWith(store.saveFile, TAG_PATH, 'img/icons/logo.svg');
    });

    it(`should save a file under a safe name when its name has spaces or symbols ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.files = [{ originalname: 'Schedule view@1x.png', buffer: Buffer.from('png') }];

      await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      assert.calledWith(store.saveFile, TAG_PATH, 'Schedule-view-1x.png');
    });

    it(`should save style uploads through the style store method ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'POST', `/${TEAM_PATH}/files`);

      assert.calledWith(store.saveStyleFile, TEAM_PATH, 'logo.svg');
    });

    it(`should answer 400 when no files were sent ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.files = [];

      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      expect(result).to.deep.equal({
        status: 400,
        body: { message: 'No files in the "file" field', details: { code: 'invalid' } },
      });
    });

    it(`should list the files saved before a failure ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.files = [
        { originalname: 'a.svg', buffer: Buffer.from('<svg/>') },
        { originalname: 'b.svg', buffer: Buffer.from('<svg/>') },
      ];
      store.saveFile.onFirstCall().resolves({ path: 'a.svg', size: 6, etag: 'e-a' });
      store.saveFile
        .onSecondCall()
        .rejects(new OverlayError('limit', 'An overlay can hold at most 25 MB'));

      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      expect(result).to.deep.equal({
        status: 413,
        body: {
          message: 'An overlay can hold at most 25 MB',
          details: { code: 'limit', saved: [{ path: 'a.svg', size: 6, etag: 'e-a' }] },
        },
      });
    });

    it(`should answer 413 before parsing when the request is too large ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`, {
        headers: { 'content-length': String(MAX_UPLOAD_BYTES + 1) },
      });

      expect(result.status).to.equal(413);
      assert.notCalled(upload);
    });

    it(`should answer 503 before parsing while the store is loading ${TestTypes.ORCHESTRATION}`, async () => {
      requireStore.throws(
        new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)'),
      );

      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/files`);

      expect(result.status).to.equal(503);
      assert.notCalled(upload);
    });
  });

  describe('access', () => {
    const routes: Array<[string, 'overlays' | 'styles', string, string, unknown?]> = [
      ['viewer', 'overlays', 'GET', `/${TAG_PATH}`],
      ['viewer', 'overlays', 'GET', `/${TAG_PATH}/files`],
      ['viewer', 'overlays', 'POST', `/${TAG_PATH}/preview`, { buffers: {} }],
      [
        'viewer',
        'overlays',
        'POST',
        `/${TAG_PATH}/duplicate`,
        { newSlug: 'mine', newName: 'Mine' },
      ],
      ['owner', 'overlays', 'PATCH', `/${TAG_PATH}`, { name: 'X' }],
      ['owner', 'overlays', 'DELETE', `/${TAG_PATH}`],
      ['owner', 'overlays', 'POST', `/${TAG_PATH}/files`],
      [
        'owner',
        'overlays',
        'PUT',
        `/${TAG_PATH}/files/style.css`,
        { content: 'x', expectedEtag: null },
      ],
      ['owner', 'overlays', 'PATCH', `/${TAG_PATH}/files/style.css`, { to: 'b.css' }],
      ['owner', 'overlays', 'DELETE', `/${TAG_PATH}/files/style.css`],
      ['owner', 'overlays', 'PUT', `/${TAG_PATH}/viewers`, { userIds: [], groups: [] }],
      ['viewer', 'styles', 'GET', `/${TEAM_PATH}`],
      ['viewer', 'styles', 'GET', `/${TEAM_PATH}/files`],
      ['viewer', 'styles', 'POST', `/${TEAM_PATH}/preview`, { overlay: TAG_PATH, buffers: {} }],
      ['viewer', 'styles', 'POST', `/${TEAM_PATH}/duplicate`, { newSlug: 'mine', newName: 'Mine' }],
      ['owner', 'styles', 'PATCH', `/${TEAM_PATH}`, { name: 'X' }],
      ['owner', 'styles', 'DELETE', `/${TEAM_PATH}`],
      ['owner', 'styles', 'POST', `/${TEAM_PATH}/files`],
      [
        'owner',
        'styles',
        'PUT',
        `/${TEAM_PATH}/files/style.css`,
        { content: 'x', expectedEtag: null },
      ],
      ['owner', 'styles', 'PATCH', `/${TEAM_PATH}/files/a.svg`, { to: 'b.svg' }],
      ['owner', 'styles', 'DELETE', `/${TEAM_PATH}/files/a.svg`],
      ['owner', 'styles', 'PUT', `/${TEAM_PATH}/viewers`, { userIds: [], groups: [] }],
    ];
    const router = (kind: 'overlays' | 'styles', user: RequestHandler) =>
      kind === 'overlays' ? overlays(user) : styles(user);

    for (const [level, kind, method, url, body] of routes) {
      it(`should let the owner through ${method} ${kind}${url} ${TestTypes.ORCHESTRATION}`, async () => {
        const result = await callRouter(router(kind, AS_ANA), app, method, url, { body });

        expect(result.status).to.be.below(400);
      });

      it(`should answer 404 to a caller with no access on ${method} ${kind}${url} ${TestTypes.ORCHESTRATION}`, async () => {
        const result = await callRouter(router(kind, AS_CAL), app, method, url, { body });

        expect(result.status).to.equal(404);
      });

      const viewerStatus =
        level === 'viewer' ? 'let a viewer through' : 'answer 403 forbidden to a viewer';
      it(`should ${viewerStatus} on ${method} ${kind}${url} ${TestTypes.ORCHESTRATION}`, async () => {
        const result = await callRouter(router(kind, AS_BEN), app, method, url, { body });

        if (level === 'viewer') expect(result.status).to.be.below(400);
        else expect(result.body).to.deep.include({ details: { code: 'forbidden' } });
      });
    }

    it(`should let a viewer in through one of their groups ${TestTypes.ORCHESTRATION}`, async () => {
      TAG.grants = grants(ANA, { groups: ['pit'] });

      const result = await callRouter(overlays(AS_BEN), app, 'GET', `/${TAG_PATH}`);

      expect(result.status).to.equal(200);
    });

    it(`should answer 404 with the unknown overlay's message to a caller with no access ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'GET', `/${TAG_PATH}`);

      expect(result.body).to.deep.equal({
        message: 'Overlay "a000000000000003/tag" not found',
        details: { code: 'not_found' },
      });
    });

    it(`should refuse a viewer's upload before parsing it ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(AS_BEN), app, 'POST', `/${TAG_PATH}/files`);

      assert.notCalled(upload);
    });

    it(`should give a viewer the owner and no viewers ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_BEN), app, 'GET', `/${TAG_PATH}`);

      expect((result.body as { meta: unknown }).meta).to.deep.equal({
        ...META,
        owner: ANA,
        access: 'viewer',
      });
    });

    it(`should give a viewer's copy to the viewer ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(AS_BEN), app, 'POST', `/${TAG_PATH}/duplicate`, {
        body: { newSlug: 'mine', newName: 'Mine' },
      });

      assert.calledOnceWithExactly(store.duplicate, TAG_PATH, 'mine', 'Mine', BEN);
    });

    it(`should list only what the caller can see ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'GET', '/');

      expect(result.body).to.deep.equal({ overlays: [] });
    });

    it(`should refuse attaching a style the caller cannot view ${TestTypes.ORCHESTRATION}`, async () => {
      TEAM.grants = grants(BEN);

      const result = await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}`, {
        body: { stylePath: TEAM_PATH },
      });

      expect(result).to.deep.equal({
        status: 400,
        body: {
          message: 'Style "a000000000000003/team" does not exist',
          details: { code: 'invalid' },
        },
      });
      assert.notCalled(store.updateSettings);
    });

    it(`should attach a style shared with the caller ${TestTypes.ORCHESTRATION}`, async () => {
      TEAM.grants = grants(BEN, { users: [ANA] });

      await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}`, {
        body: { stylePath: TEAM_PATH },
      });

      assert.calledOnceWithExactly(store.updateSettings, TAG_PATH, { stylePath: TEAM_PATH });
    });

    it(`should keep the attached style without access to it ${TestTypes.ORCHESTRATION}`, async () => {
      TAG.meta = { ...META, stylePath: TEAM_PATH };
      TEAM.grants = grants(BEN);

      const result = await callRouter(overlays(), app, 'PATCH', `/${TAG_PATH}`, {
        body: { name: 'X', stylePath: TEAM_PATH },
      });

      expect(result.status).to.equal(200);
    });

    it(`should name only visible overlays when refusing a style delete ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'DELETE', `/${TEAM_PATH}`);
      const canSee = store.deleteStyle.firstCall.args[1] as (b: OverlayBundle) => boolean;

      expect([canSee(TAG), canSee({ ...TAG, grants: grants(BEN) })]).to.deep.equal([true, false]);
    });

    it(`should refuse a style preview on an overlay the caller cannot see ${TestTypes.ORCHESTRATION}`, async () => {
      TAG.grants = grants(BEN);

      const result = await callRouter(styles(), app, 'POST', `/${TEAM_PATH}/preview`, {
        body: { overlay: TAG_PATH, buffers: {} },
      });

      expect(result.status).to.equal(404);
    });
  });

  describe('PUT /:owner/:slug/viewers', () => {
    const put = (body: unknown, user: RequestHandler = AS_ANA) =>
      callRouter(overlays(user), app, 'PUT', `/${TAG_PATH}/viewers`, { body });

    it(`should replace the viewers and answer the owner's view ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await put({ userIds: [4], groups: ['crew'] });

      assert.calledOnceWithExactly(store.setViewers, 'overlay', TAG_PATH, {
        userIds: [4],
        groups: ['crew'],
      });
      expect((result.body as { access: string }).access).to.equal('owner');
    });

    it(`should write a style's viewers to the style ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PUT', `/${TEAM_PATH}/viewers`, {
        body: { userIds: [], groups: ['crew'] },
      });

      assert.calledOnceWithExactly(store.setViewers, 'style', TEAM_PATH, {
        userIds: [],
        groups: ['crew'],
      });
    });

    it(`should refuse the owner as a viewer ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await put({ userIds: [3], groups: [] });

      expect(result.body).to.deep.equal({
        message: 'The owner cannot be a viewer',
        details: { code: 'invalid' },
      });
      assert.notCalled(store.setViewers);
    });

    it(`should refuse adding a group the owner is not in ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await put({ userIds: [], groups: ['crew', 'admins'] });

      expect(result.body).to.deep.equal({
        message: 'You are not in group "admins"',
        details: { code: 'invalid' },
      });
    });

    it(`should keep a shared group the owner has since left ${TestTypes.ORCHESTRATION}`, async () => {
      await put({ userIds: [], groups: ['pit'] });

      assert.calledOnceWithExactly(store.setViewers, 'overlay', TAG_PATH, {
        userIds: [],
        groups: ['pit'],
      });
    });

    it(`should answer 400 for a body of the wrong type ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await put({ userIds: ['4'], groups: [] });

      expect(result.status).to.equal(400);
    });

    it(`should pass on the store's refusal of an unknown user ${TestTypes.ORCHESTRATION}`, async () => {
      store.setViewers.rejects(new OverlayError('invalid', 'No user with id 99'));

      const result = await put({ userIds: [99], groups: [] });

      expect(result.body).to.deep.equal({
        message: 'No user with id 99',
        details: { code: 'invalid' },
      });
    });
  });

  describe('OBS URLs', () => {
    it(`should give the caller their URL, making their key on first use ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/url`);

      expect(result).to.deep.equal({
        status: 200,
        body: { path: `/o/${TAG_PATH}/${'K'.repeat(22)}/`, url: null },
      });
      assert.calledOnceWithExactly(store.ensureKey, TAG_PATH, ANA.id);
    });

    it(`should give a viewer their own URL ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(AS_BEN), app, 'PUT', `/${TAG_PATH}/url`);

      assert.calledOnceWithExactly(store.ensureKey, TAG_PATH, BEN.id);
    });

    it(`should answer 404 for a URL to an overlay the caller cannot see ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'PUT', `/${TAG_PATH}/url`);

      expect(result.status).to.equal(404);
      assert.notCalled(store.ensureKey);
    });

    it(`should reset the caller's key ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/url/reset`);

      expect(result.body).to.deep.equal({ path: `/o/${TAG_PATH}/${'N'.repeat(22)}/`, url: null });
      assert.calledOnceWithExactly(store.resetKey, TAG_PATH, ANA.id);
    });

    it(`should give the full URL at the configured public address ${TestTypes.ORCHESTRATION}`, async () => {
      app.config = configWith({ publicUrl: 'https://iengineer.example.com' });

      const result = await callRouter(overlays(), app, 'PUT', `/${TAG_PATH}/url`);

      expect(result.body).to.deep.equal({
        path: `/o/${TAG_PATH}/${'K'.repeat(22)}/`,
        url: `https://iengineer.example.com/o/${TAG_PATH}/${'K'.repeat(22)}/`,
      });
    });

    it(`should give the full new URL at the public address after a reset ${TestTypes.ORCHESTRATION}`, async () => {
      app.config = configWith({ publicUrl: 'https://iengineer.example.com' });

      const result = await callRouter(overlays(), app, 'POST', `/${TAG_PATH}/url/reset`);

      expect((result.body as { url: string }).url).to.equal(
        `https://iengineer.example.com/o/${TAG_PATH}/${'N'.repeat(22)}/`,
      );
    });
  });

  describe('raw files', () => {
    it(`should serve an overlay's saved file to a viewer ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_BEN), app, 'GET', `/${TAG_PATH}/raw/style.css`);

      expect(result).to.deep.equal({ status: 200, body: 'b{}' });
    });

    it(`should serve a style's saved file ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'GET', `/${TEAM_PATH}/raw/style.css`);

      expect(result).to.deep.equal({ status: 200, body: 'i{}' });
    });

    it(`should not serve a template ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', `/${TAG_PATH}/raw/index.njk`);

      expect(result.status).to.equal(404);
    });

    it(`should answer 404 to a caller with no access ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'GET', `/${TAG_PATH}/raw/style.css`);

      expect(result.status).to.equal(404);
    });
  });

  describe('GET /:owner/:slug/metrics', () => {
    const MINE = {
      id: 9,
      name: 'Fuel per lap',
      slug: 'fuel_lap',
      owned: true,
      builtin: false,
      definition: { source: 'laps', shape: 'value' },
    };
    const BUILTIN = {
      ...MINE,
      id: 1,
      name: 'Best lap',
      slug: 'best_lap',
      owned: false,
      builtin: true,
    };
    let list: SinonStub;

    beforeEach(() => {
      list = stub().resolves([BUILTIN, MINE]);
      app.metrics = { list };
    });

    it(`should list the owner's own metrics for the owner ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', `/${TAG_PATH}/metrics`);

      expect(result).to.deep.equal({
        status: 200,
        body: {
          metrics: [{ name: 'Fuel per lap', slug: 'fuel_lap', shape: 'value', playerOnly: false }],
        },
      });
      assert.calledOnceWithExactly(list, ANA.id);
    });

    it(`should list the owner's metrics for a viewer, not the viewer's ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(AS_BEN), app, 'GET', `/${TAG_PATH}/metrics`);

      assert.calledOnceWithExactly(list, ANA.id);
    });

    it(`should answer 404 to a user the overlay is not shared with ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'GET', `/${TAG_PATH}/metrics`);

      expect(result.status).to.equal(404);
      assert.notCalled(list);
    });
  });

  describe('GET /_data', () => {
    it(`should answer the data feed to a signed-in user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', '/_data');

      expect(result).to.deep.equal({ status: 200, body: '{"dataVersion":1}' });
    });

    it(`should answer 401 without a user ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(refuseUser), app, 'GET', '/_data');

      expect(result.status).to.equal(401);
    });

    it(`should read the built-ins only without an overlay ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'GET', '/_data');

      assert.calledOnceWithExactly(liveFeed, ANA.id, null);
    });

    it(`should read the edited overlay's owner's metrics for a viewer ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(AS_BEN), app, 'GET', '/_data', { query: { overlay: TAG_PATH } });

      assert.calledOnceWithExactly(liveFeed, BEN.id, ANA.id);
    });

    it(`should answer 404 for an overlay the caller may not see ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(AS_CAL), app, 'GET', '/_data', {
        query: { overlay: TAG_PATH },
      });

      expect(result.status).to.equal(404);
      assert.notCalled(liveFeed);
    });
  });
});
