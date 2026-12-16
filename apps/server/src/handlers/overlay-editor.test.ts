import { expect } from 'chai';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { assert, match, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { grants } from '../../test/helpers/grants.js';
import { callRouter, passUser, refuseUser } from '../../test/helpers/router-harness.js';
import { OverlayError, kindOf } from '../entities/overlays/files.js';
import { OverlayRenderer } from '../entities/overlays/render.js';
import { PreviewStore } from '../entities/overlays/previews.js';
import type { ExposedMetric } from '../entities/overlays/metrics/types.js';
import type { OverlayBundle, OverlayFile, StyleBundle } from '../entities/overlays/store.js';
import { MAX_UPLOAD_BYTES } from './overlay-upload.js';
import { createOverlayEditorRouter, createStyleEditorRouter } from './overlay-editor.js';

const file = (path: string, text: string): OverlayFile => ({
  path,
  content: Buffer.from(text),
  contentType: kindOf(path)!.contentType,
  size: text.length,
  etag: `e-${path}`,
  updatedAt: 0,
});

const META = {
  id: 1,
  slug: 'tag',
  name: 'Tag',
  width: null,
  height: null,
  pollMs: 1000,
  live: true,
  styleSlug: null,
  createdAt: 0,
  updatedAt: 0,
};
const STYLE_META = { id: 9, slug: 'team', name: 'Team', createdAt: 0, updatedAt: 0 };

const TAG: OverlayBundle = {
  meta: META,
  files: new Map([
    ['index.njk', file('index.njk', '<p>{{ player.name }}</p>')],
    ['style.css', file('style.css', 'b{}')],
  ]),
  grants: grants(),
};
const TEAM: StyleBundle = {
  meta: STYLE_META,
  files: new Map([['style.css', file('style.css', 'i{}')]]),
  grants: grants(),
};

type StoreStub = Record<string, SinonStub>;

function storeStub(): StoreStub {
  const notFound = () => new OverlayError('not_found', 'nope');
  return {
    list: stub().returns([META]),
    get: stub().callsFake((s: string) => (s === 'tag' ? TAG : undefined)),
    require: stub().callsFake((s: string) => {
      if (s !== 'tag') throw notFound();
      return TAG;
    }),
    listStyles: stub().returns([STYLE_META]),
    getStyle: stub().callsFake((s: string | null) => (s === 'team' ? TEAM : undefined)),
    requireStyle: stub().callsFake((s: string) => {
      if (s !== 'team') throw notFound();
      return TEAM;
    }),
    overlaysUsing: stub().returns([]),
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
  let app: Record<string, unknown>;
  let upload: SinonStub;
  let uploaded: { files: Array<{ originalname: string; buffer: Buffer }>; dir?: string };

  beforeEach(() => {
    store = storeStub();
    requireStore = stub().returns(store);
    previews = new PreviewStore();
    exposed = [];
    app = { overlays: { requireStore, previews, renderer: new OverlayRenderer(), metrics: { exposed: () => exposed } } };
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

  const overlays = (requireUser: RequestHandler = passUser) =>
    createOverlayEditorRouter({ requireUser, upload: upload as unknown as RequestHandler }) as unknown as RequestHandler;
  const styles = (requireUser: RequestHandler = passUser) =>
    createStyleEditorRouter({ requireUser, upload: upload as unknown as RequestHandler }) as unknown as RequestHandler;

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
      requireStore.throws(new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)'));

      const result = await callRouter(overlays(), app, 'GET', '/');

      expect(result).to.deep.equal({
        status: 503,
        body: { message: 'Overlay storage is not available (is PostgreSQL up?)', details: { code: 'unavailable' } },
      });
    });

    it(`should answer 400 for a body of the wrong type before the store ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'PATCH', '/tag', { body: { pollMs: 'fast' } });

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

      const result = await callRouter(overlays(), app, 'PUT', '/tag/files/style.css', {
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
      expect((result.body as { overlays: Array<{ slug: string }> }).overlays.map((o) => o.slug)).to.deep.equal(['tag']);
    });

    it(`should create an overlay with null sizes by default ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/', { body: { slug: 'tag', name: 'Tag', extra: 1 } });

      expect(result).to.deep.equal({ status: 201, body: META });
      assert.calledOnceWithExactly(store.create, { slug: 'tag', name: 'Tag', width: null, height: null });
    });

    it(`should answer an overlay's editor data ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', '/tag');
      const body = result.body as { meta: unknown; files: Array<{ path: string }>; styles: unknown };

      expect(body.meta).to.deep.equal(META);
      expect(body.files.map((f) => f.path)).to.deep.equal(['index.njk', 'style.css']);
      expect(body.styles).to.deep.equal([{ slug: 'team', name: 'Team' }]);
    });

    it(`should answer 404 for an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', '/nope');

      expect(result.status).to.equal(404);
    });

    it(`should update settings with only the known fields ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PATCH', '/tag', {
        body: { pollMs: 500, live: false, styleSlug: null, width: null, bogus: true },
      });

      assert.calledOnceWithExactly(store.updateSettings, 'tag', {
        pollMs: 500,
        live: false,
        styleSlug: null,
        width: null,
      });
    });

    it(`should delete an overlay with 204 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'DELETE', '/tag');

      expect(result.status).to.equal(204);
      assert.calledOnceWithExactly(store.delete, 'tag');
    });

    it(`should duplicate an overlay with 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/duplicate', {
        body: { newSlug: 'tag-2', newName: 'Tag copy' },
      });

      expect(result.status).to.equal(201);
      assert.calledOnceWithExactly(store.duplicate, 'tag', 'tag-2', 'Tag copy');
    });

    it(`should list an overlay's files ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'GET', '/tag/files');

      expect((result.body as Array<{ path: string }>).map((f) => f.path)).to.deep.equal(['index.njk', 'style.css']);
    });

    it(`should save a file with the etag the editor saw ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', '/tag/files/style.css', { body: { content: 'b{}', expectedEtag: 'e1' } });

      assert.calledOnceWithExactly(store.saveFile, 'tag', 'style.css', match((b: Buffer) => b.toString() === 'b{}'), 'e1');
    });

    it(`should save a new file with a null etag ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', '/tag/files/a.css', { body: { content: '', expectedEtag: null } });

      assert.calledOnceWithExactly(store.saveFile, 'tag', 'a.css', match.instanceOf(Buffer), null);
    });

    it(`should skip the etag guard when forced ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', '/tag/files/style.css', {
        body: { content: 'b{}', expectedEtag: 'e1', force: true },
      });

      assert.calledOnceWithExactly(store.saveFile, 'tag', 'style.css', match.instanceOf(Buffer), undefined);
    });

    it(`should answer the saved file ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'PUT', '/tag/files/style.css', {
        body: { content: 'b{}', expectedEtag: 'e1' },
      });

      expect(result.body).to.deep.include({ path: 'style.css', etag: 'e-style.css', text: true });
    });

    it(`should decode a nested file path ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PUT', '/tag/files/css/main%20file.css', {
        body: { content: '', expectedEtag: null },
      });

      assert.calledWith(store.saveFile, 'tag', 'css/main file.css');
    });

    it(`should rename a file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(overlays(), app, 'PATCH', '/tag/files/style.css', { body: { to: 'css/main.css' } });

      assert.calledOnceWithExactly(store.renameFile, 'tag', 'style.css', 'css/main.css');
    });

    it(`should delete a file and answer the remaining files ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'DELETE', '/tag/files/style.css');

      expect(result.status).to.equal(200);
      assert.calledOnceWithExactly(store.deleteFile, 'tag', 'style.css');
    });
  });

  describe('/api/v1/styles', () => {
    it(`should list styles ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'GET', '/');

      expect((result.body as { styles: Array<{ slug: string }> }).styles.map((s) => s.slug)).to.deep.equal(['team']);
    });

    it(`should create a style with 201 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', '/', { body: { slug: 'team', name: 'Team' } });

      expect(result).to.deep.equal({ status: 201, body: STYLE_META });
      assert.calledOnceWithExactly(store.createStyle, { slug: 'team', name: 'Team' });
    });

    it(`should answer a style's editor data ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'GET', '/team');
      const body = result.body as { meta: unknown; files: Array<{ path: string }>; overlays: Array<{ slug: string }> };

      expect(body.meta).to.deep.equal(STYLE_META);
      expect(body.files.map((f) => f.path)).to.deep.equal(['style.css']);
      expect(body.overlays.map((o) => o.slug)).to.deep.equal(['tag']);
    });

    it(`should update a style ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PATCH', '/team', { body: { name: 'Crew' } });

      assert.calledOnceWithExactly(store.updateStyle, 'team', { name: 'Crew' });
    });

    it(`should delete a style with 204 ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'DELETE', '/team');

      expect(result.status).to.equal(204);
    });

    it(`should answer 409 in_use when the style is attached ${TestTypes.ORCHESTRATION}`, async () => {
      store.deleteStyle.rejects(new OverlayError('in_use', 'The style is used by Tag'));

      const result = await callRouter(styles(), app, 'DELETE', '/team');

      expect(result).to.deep.equal({ status: 409, body: { message: 'The style is used by Tag', details: { code: 'in_use' } } });
    });

    it(`should duplicate a style ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'POST', '/team/duplicate', { body: { newSlug: 'team-2', newName: 'Team copy' } });

      assert.calledOnceWithExactly(store.duplicateStyle, 'team', 'team-2', 'Team copy');
    });

    it(`should save a style file through the style store method ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PUT', '/team/files/style.css', { body: { content: 'i{}', expectedEtag: 'e1' } });

      assert.calledOnceWithExactly(store.saveStyleFile, 'team', 'style.css', match.instanceOf(Buffer), 'e1');
    });

    it(`should rename a style file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'PATCH', '/team/files/a.svg', { body: { to: 'b.svg' } });

      assert.calledOnceWithExactly(store.renameStyleFile, 'team', 'a.svg', 'b.svg');
    });

    it(`should delete a style file ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'DELETE', '/team/files/a.svg');

      assert.calledOnceWithExactly(store.deleteStyleFile, 'team', 'a.svg');
    });
  });

  describe('previews', () => {
    it(`should answer a preview url with no error for a template that renders ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/preview', {
        body: { buffers: { 'index.njk': '<b>{{ player.name }}</b>' } },
      });
      const body = result.body as { id: string; url: string; error: unknown };

      expect(result.status).to.equal(200);
      expect(body.url).to.equal(`/o/_preview/${body.id}/`);
      expect(body.error).to.equal(null);
    });

    it(`should keep the session's buffers for the preview routes ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/preview', {
        body: { buffers: { 'style.css': 'draft{}' } },
      });

      expect(previews.get((result.body as { id: string }).id)?.buffers.get('style.css')?.toString()).to.equal('draft{}');
    });

    it(`should answer 200 with the template error's file ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/preview', {
        body: { buffers: { 'index.njk': '{{ x | nope }}' } },
      });

      expect(result.status).to.equal(200);
      expect((result.body as { error: { file: string } }).error.file).to.equal('index.njk');
    });

    it(`should keep the id when the editor passes a live previewId ${TestTypes.ORCHESTRATION}`, async () => {
      const first = await callRouter(overlays(), app, 'POST', '/tag/preview', { body: { buffers: {} } });
      const id = (first.body as { id: string }).id;

      const second = await callRouter(overlays(), app, 'POST', '/tag/preview', { body: { buffers: {}, previewId: id } });

      expect((second.body as { id: string }).id).to.equal(id);
    });

    it(`should check the preview against sample values of the exposed metrics ${TestTypes.ORCHESTRATION}`, async () => {
      exposed = [
        {
          id: 5,
          slug: 'avg_lap',
          name: 'Average lap',
          definition: { source: 'laps', field: 'lap_time', aggregation: 'avg', filter: {}, window: { kind: 'all' } },
          stamp: 'u1',
        },
      ];

      const render = stub((app.overlays as { renderer: OverlayRenderer }).renderer, 'render').resolves('');

      await callRouter(overlays(), app, 'POST', '/tag/preview', { body: { buffers: {} } });

      expect(render.firstCall.args[1].metrics).to.have.property('avg_lap');
    });

    it(`should answer 404 when previewing an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/nope/preview', { body: { buffers: {} } });

      expect(result.status).to.equal(404);
    });

    it(`should answer 400 when a buffer path climbs out of the overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/preview', { body: { buffers: { '../x.njk': 'x' } } });

      expect(result.status).to.equal(400);
    });

    it(`should preview a style's buffers on the chosen overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', '/team/preview', {
        body: { overlay: 'tag', buffers: { 'style.css': 'draft{}' } },
      });
      const session = previews.get((result.body as { id: string }).id);

      expect(session?.slug).to.equal('tag');
      expect(session?.style?.slug).to.equal('team');
      expect(session?.style?.buffers.get('style.css')?.toString()).to.equal('draft{}');
    });

    it(`should answer 404 when previewing a style on an unknown overlay ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(styles(), app, 'POST', '/team/preview', { body: { overlay: 'nope', buffers: {} } });

      expect(result.status).to.equal(404);
    });
  });

  describe('uploads', () => {
    it(`should save each uploaded file without an etag guard and list it ${TestTypes.ORCHESTRATION}`, async () => {
      store.saveFile.resolves({ path: 'logo.svg', size: 6, etag: 'e-logo' });

      const result = await callRouter(overlays(), app, 'POST', '/tag/files');

      expect(result).to.deep.equal({ status: 200, body: { saved: [{ path: 'logo.svg', size: 6, etag: 'e-logo' }] } });
      assert.calledOnceWithExactly(store.saveFile, 'tag', 'logo.svg', uploaded.files[0].buffer, undefined);
    });

    it(`should put files under dir with its slashes trimmed ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.dir = '/img/icons/';

      await callRouter(overlays(), app, 'POST', '/tag/files');

      assert.calledWith(store.saveFile, 'tag', 'img/icons/logo.svg');
    });

    it(`should save a file under a safe name when its name has spaces or symbols ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.files = [{ originalname: 'Schedule view@1x.png', buffer: Buffer.from('png') }];

      await callRouter(overlays(), app, 'POST', '/tag/files');

      assert.calledWith(store.saveFile, 'tag', 'Schedule-view-1x.png');
    });

    it(`should save style uploads through the style store method ${TestTypes.ORCHESTRATION}`, async () => {
      await callRouter(styles(), app, 'POST', '/team/files');

      assert.calledWith(store.saveStyleFile, 'team', 'logo.svg');
    });

    it(`should answer 400 when no files were sent ${TestTypes.ORCHESTRATION}`, async () => {
      uploaded.files = [];

      const result = await callRouter(overlays(), app, 'POST', '/tag/files');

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
      store.saveFile.onSecondCall().rejects(new OverlayError('limit', 'An overlay can hold at most 25 MB'));

      const result = await callRouter(overlays(), app, 'POST', '/tag/files');

      expect(result).to.deep.equal({
        status: 413,
        body: {
          message: 'An overlay can hold at most 25 MB',
          details: { code: 'limit', saved: [{ path: 'a.svg', size: 6, etag: 'e-a' }] },
        },
      });
    });

    it(`should answer 413 before parsing when the request is too large ${TestTypes.ORCHESTRATION}`, async () => {
      const result = await callRouter(overlays(), app, 'POST', '/tag/files', {
        headers: { 'content-length': String(MAX_UPLOAD_BYTES + 1) },
      });

      expect(result.status).to.equal(413);
      assert.notCalled(upload);
    });

    it(`should answer 503 before parsing while the store is loading ${TestTypes.ORCHESTRATION}`, async () => {
      requireStore.throws(new OverlayError('unavailable', 'Overlay storage is not available (is PostgreSQL up?)'));

      const result = await callRouter(overlays(), app, 'POST', '/tag/files');

      expect(result.status).to.equal(503);
      assert.notCalled(upload);
    });
  });
});
