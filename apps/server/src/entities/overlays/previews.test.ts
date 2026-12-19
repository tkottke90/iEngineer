import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { grants } from '../../../test/helpers/grants.js';
import { OverlayError, kindOf } from './files.js';
import { OverlayRenderer } from './render.js';
import type { OverlayBundle, StyleBundle } from './store.js';
import { sampleContext } from './sample.js';
import { PreviewStore, effectiveStylePath, servedFromPreview } from './previews.js';

// Ported from the "PreviewStore" block of apps/hub-server/tests/unit/overlays/editor.test.ts, one scenario per test.

function bundle(files: Record<string, string>, stylePath: string | null = null): OverlayBundle {
  return {
    meta: {
      id: 1,
      slug: 'demo',
      path: 'p/demo',
      name: 'Demo',
      width: 400,
      height: 100,
      pollMs: 1000,
      live: true,
      stylePath,
      createdAt: 0,
      updatedAt: 0,
    },
    files: new Map(
      Object.entries(files).map(([path, text]) => [
        path,
        {
          path,
          content: Buffer.from(text),
          contentType: kindOf(path)!.contentType,
          size: text.length,
          etag: `e-${path}`,
          updatedAt: 0,
        },
      ]),
    ),
    grants: grants(),
    styleId: null,
  };
}

function styleBundle(slug: string, files: Record<string, string>): StyleBundle {
  return {
    meta: { id: 9, slug, path: `p/${slug}`, name: slug, createdAt: 0, updatedAt: 0 },
    files: bundle(files).files,
    grants: grants(),
  };
}

describe('PreviewStore', () => {
  describe('#put', () => {
    it(`should start a session served at /o/_preview/<id>/ ${TestTypes.UNIT}`, () => {
      const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

      expect(servedFromPreview(s, bundle({ 'index.njk': 'x' })).base).to.equal(
        `/o/_preview/${s.id}/`,
      );
    });

    it(`should give the session a 16-hex-digit id ${TestTypes.UNIT}`, () => {
      const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

      expect(s.id).to.match(/^[a-f0-9]{16}$/);
    });

    it(`should keep the id of a live session for the same overlay ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore();
      const a = store.put({ path: 'p/demo', buffers: { 'index.njk': 'a' } });

      const b = store.put({ path: 'p/demo', buffers: { 'index.njk': 'b' } }, a.id);

      expect(b.id).to.equal(a.id);
    });

    it(`should bump seq when a live session is updated ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore();
      const a = store.put({ path: 'p/demo', buffers: {} });

      const b = store.put({ path: 'p/demo', buffers: {} }, a.id);

      expect(b.seq).to.equal(2);
    });

    it(`should start a new session when the id belongs to another overlay ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore();
      const a = store.put({ path: 'p/demo', buffers: {} });

      const b = store.put({ path: 'p/other', buffers: {} }, a.id);

      expect(b.id).to.not.equal(a.id);
    });

    it(`should drop binary buffers ${TestTypes.UNIT}`, () => {
      const s = new PreviewStore().put({
        path: 'p/demo',
        buffers: { 'index.njk': 'b', 'logo.png': 'x' },
      });

      expect([...s.buffers.keys()]).to.deep.equal(['index.njk']);
    });

    it(`should throw invalid when a buffer path climbs out of the overlay ${TestTypes.UNIT}`, () => {
      expect(() =>
        new PreviewStore().put({ path: 'p/demo', buffers: { '../x.njk': 'x' } }),
      ).to.throw(OverlayError);
    });

    it(`should keep at most max sessions, dropping the oldest ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore(1_000, 3);
      const first = store.put({ path: 'p/demo', buffers: {} }, undefined, 0);
      store.put({ path: 'p/demo', buffers: {} }, undefined, 0);
      store.put({ path: 'p/demo', buffers: {} }, undefined, 0);
      store.put({ path: 'p/demo', buffers: {} }, undefined, 0);

      expect(store.size).to.equal(3);
      expect(store.get(first.id, 0)).to.equal(undefined);
    });
  });

  describe('#get', () => {
    it(`should return a session before it expires ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore(1_000, 3);
      const s = store.put({ path: 'p/demo', buffers: {} }, undefined, 0);

      expect(store.get(s.id, 999)).to.equal(s);
    });

    it(`should return nothing once the session has expired ${TestTypes.UNIT}`, () => {
      const store = new PreviewStore(1_000, 3);
      const s = store.put({ path: 'p/demo', buffers: {} }, undefined, 0);

      expect(store.get(s.id, 1_000)).to.equal(undefined);
    });
  });
});

describe('servedFromPreview', () => {
  it(`should render unsaved template buffers over saved files ${TestTypes.UNIT}`, async () => {
    const s = new PreviewStore().put({
      path: 'p/demo',
      buffers: { 'index.njk': '<b>{{ player.name }}</b>' },
    });
    const served = servedFromPreview(s, bundle({ 'index.njk': '<p>{{ player.name }}</p>' }));

    expect(await new OverlayRenderer().render(served.source, sampleContext(1))).to.equal(
      '<b>Alex Rivera</b>',
    );
  });

  it(`should serve an unsaved file buffer over the saved file ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: { 's.css': 'b{color:red}' } });

    const served = servedFromPreview(s, bundle({ 'index.njk': 'x', 's.css': 'p{}' }));

    expect(served.file('s.css')!.content.toString()).to.equal('b{color:red}');
  });

  it(`should give a buffer a per-revision etag ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: { 's.css': 'b{}' } });

    expect(servedFromPreview(s, bundle({ 'index.njk': 'x' })).file('s.css')!.etag).to.equal('p1-3');
  });

  it(`should serve a saved file that has no buffer ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    expect(
      servedFromPreview(s, bundle({ 'index.njk': 'x', 's.css': 'p{}' })).file('s.css')!.etag,
    ).to.equal('e-s.css');
  });

  it(`should link the overlay's own style under the preview ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    const served = servedFromPreview(
      s,
      bundle({ 'index.njk': 'x' }, 'own'),
      styleBundle('own', { 'style.css': 'own{}' }),
    );

    expect(served.styleHref).to.match(new RegExp(`^/o/_preview/${s.id}/_style/style\\.css`));
  });

  it(`should serve the overlay's own style files when nothing overrides them ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    const served = servedFromPreview(
      s,
      bundle({ 'index.njk': 'x' }, 'own'),
      styleBundle('own', { 'style.css': 'own{}' }),
    );

    expect(served.styleFile('style.css')!.content.toString()).to.equal('own{}');
  });

  it(`should serve style buffers over the saved style ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({
      path: 'p/demo',
      buffers: {},
      style: { path: 'p/other', buffers: { 'style.css': 'draft{}' } },
    });

    const served = servedFromPreview(
      s,
      bundle({ 'index.njk': 'x' }),
      styleBundle('other', { 'style.css': 'saved{}' }),
    );

    expect(served.styleFile('style.css')!.content.toString()).to.equal('draft{}');
  });

  it(`should serve saved style files that have no buffer ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({
      path: 'p/demo',
      buffers: {},
      style: { path: 'p/other', buffers: {} },
    });

    const served = servedFromPreview(
      s,
      bundle({ 'index.njk': 'x' }),
      styleBundle('other', { 'style.css': 'saved{}', 'logo.svg': '<svg/>' }),
    );

    expect(served.styleFile('logo.svg')!.content.toString()).to.equal('<svg/>');
  });

  it(`should ignore binary style buffers ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({
      path: 'p/demo',
      buffers: {},
      style: { path: 'p/other', buffers: { 'font.woff2': 'bin' } },
    });

    const served = servedFromPreview(
      s,
      bundle({ 'index.njk': 'x' }),
      styleBundle('other', { 'style.css': 'saved{}' }),
    );

    expect(served.styleFile('font.woff2')).to.equal(undefined);
  });

  it(`should have no style link without a style ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    expect(servedFromPreview(s, bundle({ 'index.njk': 'x' })).styleHref).to.equal(null);
  });

  it(`should serve no style files without a style ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    expect(servedFromPreview(s, bundle({ 'index.njk': 'x' })).styleFile('style.css')).to.equal(
      undefined,
    );
  });
});

describe('effectiveStylePath', () => {
  it(`should be the overlay's own style without an override ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({ path: 'p/demo', buffers: {} });

    expect(effectiveStylePath(s, bundle({ 'index.njk': 'x' }, 'own'))).to.equal('own');
  });

  it(`should be the override when the session carries one ${TestTypes.UNIT}`, () => {
    const s = new PreviewStore().put({
      path: 'p/demo',
      buffers: {},
      style: { path: 'p/other', buffers: {} },
    });

    expect(effectiveStylePath(s, bundle({ 'index.njk': 'x' }, 'own'))).to.equal('p/other');
  });

  it(`should keep the previewing user so the preview shows their live session ${TestTypes.UNIT}`, () => {
    const store = new PreviewStore();

    expect(store.put({ path: 'a/b', buffers: {}, userId: 7 }).userId).to.equal(7);
  });

  it(`should have no user when none is given ${TestTypes.UNIT}`, () => {
    expect(new PreviewStore().put({ path: 'a/b', buffers: {} }).userId).to.equal(null);
  });
});
