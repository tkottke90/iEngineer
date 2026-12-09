import { describe, it } from 'mocha';
import { expect } from 'chai';
import { OVERLAY_FIELDS } from '@iracing-engineer/types';
import {
  PreviewStore,
  effectiveStyleSlug,
  servedFromPreview,
} from '../../../src/overlays/previews.js';
import { run } from '../../../src/overlays/editor-api.js';
import { OverlayError, kindOf } from '../../../src/overlays/files.js';
import { OverlayRenderer } from '../../../src/overlays/render.js';
import type { OverlayBundle, StyleBundle } from '../../../src/overlays/store.js';
import { sampleContext } from '../../../src/overlays/sample.js';
import {
  buildFieldTree,
  loopFor,
  snippetFor,
  valueAt,
  type FieldNode,
} from '../../../src/overlays/ui/field-reference.js';
import { slugify } from '../../../src/pages/overlays/list.js';

function bundle(files: Record<string, string>): OverlayBundle {
  return {
    meta: {
      id: 1,
      slug: 'demo',
      name: 'Demo',
      width: 400,
      height: 100,
      pollMs: 1000,
      live: true,
      styleSlug: null,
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
  };
}

function styleBundle(slug: string, files: Record<string, string>): StyleBundle {
  return {
    meta: { id: 9, slug, name: slug, createdAt: 0, updatedAt: 0 },
    files: bundle(files).files,
  };
}

describe('PreviewStore', () => {
  it('layers unsaved text buffers over saved files', async () => {
    const store = new PreviewStore();
    const b = bundle({
      'index.njk': '<p>{{ player.name }}</p><link href="./s.css">',
      's.css': 'p{}',
    });
    const s = store.put({
      slug: 'demo',
      buffers: { 'index.njk': '<b>{{ player.name }}</b>', 's.css': 'b{color:red}' },
    });
    const served = servedFromPreview(s, b);
    expect(served.base).to.equal(`/o/_preview/${s.id}/`);
    expect(await new OverlayRenderer().render(served.source, sampleContext(1))).to.equal(
      '<b>Alex Rivera</b>',
    );
    expect(served.file('s.css')!.content.toString()).to.equal('b{color:red}');
  });

  it('reuses a live id for the same overlay and ignores binary paths', () => {
    const store = new PreviewStore();
    const a = store.put({ slug: 'demo', buffers: { 'index.njk': 'a' } });
    const b = store.put({ slug: 'demo', buffers: { 'index.njk': 'b', 'logo.png': 'x' } }, a.id);
    expect(b.id).to.equal(a.id);
    expect(b.seq).to.equal(2);
    expect([...b.buffers.keys()]).to.deep.equal(['index.njk']);
    expect(
      store.put({ slug: 'other', buffers: {} }, a.id).id,
      'different overlay → new id',
    ).to.not.equal(a.id);
    expect(() => store.put({ slug: 'demo', buffers: { '../x.njk': 'x' } })).to.throw(OverlayError);
  });

  it('layers style buffers over saved style files, and overrides the overlay style', () => {
    const preview = new PreviewStore();
    const own = styleBundle('own', { 'style.css': 'own{}' });
    const other = styleBundle('other', { 'style.css': 'saved{}', 'logo.svg': '<svg/>' });
    const b = { ...bundle({ 'index.njk': 'x' }) };
    b.meta = { ...b.meta, styleSlug: 'own' };

    const plain = preview.put({ slug: 'demo', buffers: {} });
    expect(effectiveStyleSlug(plain, b)).to.equal('own');
    const ownServed = servedFromPreview(plain, b, own);
    expect(ownServed.styleHref).to.match(new RegExp(`^/o/_preview/${plain.id}/_style/style\\.css`));
    expect(ownServed.styleFile('style.css')!.content.toString()).to.equal('own{}');

    const s = preview.put({
      slug: 'demo',
      buffers: {},
      style: { slug: 'other', buffers: { 'style.css': 'draft{}', 'font.woff2': 'bin' } },
    });
    expect(effectiveStyleSlug(s, b)).to.equal('other');
    const served = servedFromPreview(s, b, other);
    expect(served.styleFile('style.css')!.content.toString()).to.equal('draft{}');
    expect(served.styleFile('logo.svg')!.content.toString()).to.equal('<svg/>');
    expect(served.styleFile('font.woff2'), 'binary buffers are ignored').to.equal(undefined);
  });

  it('has no style link without a style', () => {
    const s = new PreviewStore().put({ slug: 'demo', buffers: {} });
    const served = servedFromPreview(s, bundle({ 'index.njk': 'x' }));
    expect(served.styleHref).to.equal(null);
    expect(served.styleFile('style.css')).to.equal(undefined);
  });

  it('expires sessions and stays bounded', () => {
    const store = new PreviewStore(1_000, 3);
    const s = store.put({ slug: 'demo', buffers: {} }, undefined, 0);
    expect(store.get(s.id, 999)).to.not.equal(undefined);
    expect(store.get(s.id, 1_000)).to.equal(undefined);
    for (let i = 0; i < 5; i++) store.put({ slug: 'demo', buffers: {} }, undefined, 2_000);
    expect(store.size).to.equal(3);
  });
});

describe('editor helpers', () => {
  it('maps OverlayError to a failed result and passes other errors through', async () => {
    expect(await run(() => 42)).to.deep.equal({ ok: true, data: 42 });
    expect(
      await run(() => {
        throw new OverlayError('conflict', 'changed elsewhere');
      }),
    ).to.deep.equal({ ok: false, code: 'conflict', error: 'changed elsewhere' });
    try {
      await run(() => {
        throw new TypeError('bug');
      });
      expect.fail('should rethrow');
    } catch (err) {
      expect(err).to.be.instanceOf(TypeError);
    }
  });

  it('suggests slugs from names', () => {
    expect(slugify('Driver Tag #2')).to.equal('driver-tag-2');
    expect(slugify('  Ünïcode — Name ')).to.equal('unicode-name');
  });

  it('builds insert snippets and reads live values for every catalogue path', () => {
    expect(snippetFor(OVERLAY_FIELDS.find((f) => f.path === 'player.iRating')!)).to.equal(
      '{{ player.iRating }}',
    );
    expect(snippetFor(OVERLAY_FIELDS.find((f) => f.path === 'standings[].name')!)).to.equal(
      '{% for d in standings %}{{ d.name }}{% endfor %}',
    );
    expect(snippetFor(OVERLAY_FIELDS.find((f) => f.path === 'battles[].ahead.name')!)).to.equal(
      '{% for b in battles %}{{ b.ahead.name }}{% endfor %}',
    );
    const ctx = sampleContext(3);
    expect(valueAt(ctx, 'player.name')).to.equal('Alex Rivera');
    expect(valueAt(ctx, 'standings[].name')).to.equal('Jane Driver');
    for (const f of OVERLAY_FIELDS) expect(valueAt(ctx, f.path), f.path).to.not.equal(undefined);
    expect(valueAt(null, 'player.name')).to.equal(null);
  });

  it('nests the catalogue into a tree with every field exactly once', () => {
    const tree = buildFieldTree(OVERLAY_FIELDS);
    const walk = (nodes: FieldNode[]): string[] =>
      nodes.flatMap((n) => [n.field.path, ...walk(n.children)]);
    expect(walk(tree).sort()).to.deep.equal(OVERLAY_FIELDS.map((f) => f.path).sort());
    expect(tree.map((n) => n.name)).to.include.members(['meta', 'player', 'standings[]']);

    const standings = tree.find((n) => n.field.path === 'standings')!;
    expect(standings.children.map((c) => c.name)).to.include('name');
    const battles = tree.find((n) => n.field.path === 'battles')!;
    const ahead = battles.children.find((c) => c.name === 'ahead')!;
    expect(ahead.children.find((c) => c.name === 'iRating')?.field.path).to.equal(
      'battles[].ahead.iRating',
    );
    const camera = tree.find((n) => n.field.path === 'camera')!;
    expect(camera.children.find((c) => c.name === 'driver')?.children.length).to.be.greaterThan(5);
  });

  it('inserts an empty loop for an array branch', () => {
    expect(loopFor('standings')).to.equal('{% for d in standings %}\n  {{ d }}\n{% endfor %}');
  });
});
