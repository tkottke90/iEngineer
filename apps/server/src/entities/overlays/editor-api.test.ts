import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { grants } from '../../../test/helpers/grants.js';
import { ENTRY_TEMPLATE, kindOf } from './files.js';
import type { OverlayBundle, OverlayFile, OverlayStore, StyleBundle } from './store.js';
import {
  editorFiles,
  overlayListItems,
  previewTargets,
  styleFiles,
  styleListItems,
  styleOptions,
  toEditorFiles,
} from './editor-api.js';

const file = (path: string, text: string): OverlayFile => ({
  path,
  content: Buffer.from(text),
  contentType: kindOf(path)!.contentType,
  size: text.length,
  etag: `e-${path}`,
  updatedAt: 5,
});

function overlay(slug: string, name: string, styleSlug: string | null, files: OverlayFile[]): OverlayBundle {
  return {
    meta: {
      id: 1,
      slug,
      name,
      width: 640,
      height: null,
      pollMs: 1000,
      live: true,
      styleSlug,
      createdAt: 0,
      updatedAt: 7,
    },
    files: new Map(files.map((f) => [f.path, f])),
    grants: grants(),
  };
}

function style(slug: string, name: string, files: OverlayFile[]): StyleBundle {
  return {
    meta: { id: 9, slug, name, createdAt: 0, updatedAt: 8 },
    files: new Map(files.map((f) => [f.path, f])),
    grants: grants(),
  };
}

/** The read side of OverlayStore over in-memory bundles, as the helpers see it. */
function storeOf(overlays: OverlayBundle[], styles: StyleBundle[]): OverlayStore {
  const bySlug = new Map(overlays.map((b) => [b.meta.slug, b]));
  const styleBySlug = new Map(styles.map((s) => [s.meta.slug, s]));
  return {
    list: () => overlays.map((b) => b.meta),
    get: (slug: string) => bySlug.get(slug),
    require: (slug: string) => bySlug.get(slug)!,
    listStyles: () => styles.map((s) => s.meta),
    getStyle: (slug: string | null | undefined) => (slug ? styleBySlug.get(slug) : undefined),
    requireStyle: (slug: string) => styleBySlug.get(slug)!,
    overlaysUsing: (slug: string) => overlays.filter((b) => b.meta.styleSlug === slug).map((b) => b.meta),
  } as unknown as OverlayStore;
}

describe('toEditorFiles', () => {
  it(`should put the entry file first, then sort by path ${TestTypes.UNIT}`, () => {
    const files = toEditorFiles([file('b.css', ''), file(ENTRY_TEMPLATE, ''), file('a.css', '')], ENTRY_TEMPLATE);

    expect(files.map((f) => f.path)).to.deep.equal(['index.njk', 'a.css', 'b.css']);
  });

  it(`should carry a text file's content inline ${TestTypes.UNIT}`, () => {
    const [f] = toEditorFiles([file('a.css', 'b{}')], ENTRY_TEMPLATE);

    expect(f).to.deep.equal({
      path: 'a.css',
      contentType: 'text/css; charset=utf-8',
      size: 3,
      etag: 'e-a.css',
      text: true,
      content: 'b{}',
      updatedAt: 5,
    });
  });

  it(`should give a binary file null content ${TestTypes.UNIT}`, () => {
    const [f] = toEditorFiles([file('logo.png', 'PNG')], ENTRY_TEMPLATE);

    expect(f).to.include({ text: false, content: null });
  });

  it(`should return no files for an empty bundle ${TestTypes.UNIT}`, () => {
    expect(toEditorFiles([], ENTRY_TEMPLATE)).to.deep.equal([]);
  });
});

describe('editorFiles', () => {
  it(`should list an overlay's files with index.njk first ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', null, [file('style.css', ''), file('index.njk', '')])], []);

    expect(editorFiles(store, 'tag').map((f) => f.path)).to.deep.equal(['index.njk', 'style.css']);
  });
});

describe('styleFiles', () => {
  it(`should list a style's files with style.css first ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [file('a.svg', '<svg/>'), file('style.css', '')])]);

    expect(styleFiles(store, 'team').map((f) => f.path)).to.deep.equal(['style.css', 'a.svg']);
  });
});

describe('styleOptions', () => {
  it(`should offer every style by slug and name ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [])]);

    expect(styleOptions(store)).to.deep.equal([{ slug: 'team', name: 'Team' }]);
  });
});

describe('previewTargets', () => {
  it(`should list overlays using the style first ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('board', 'Board', null, []), overlay('tag', 'Tag', 'team', [])], []);

    expect(previewTargets(store, 'team').map((t) => t.slug)).to.deep.equal(['tag', 'board']);
  });

  it(`should mark which overlays have the style attached ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', 'team', [])], []);

    expect(previewTargets(store, 'team')).to.deep.equal([
      { slug: 'tag', name: 'Tag', width: 640, height: null, attached: true },
    ]);
  });
});

describe('overlayListItems', () => {
  it(`should describe each overlay with its file count and style name ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('tag', 'Tag', 'team', [file('index.njk', ''), file('style.css', '')])],
      [style('team', 'Team', [])],
    );

    expect(overlayListItems(store)).to.deep.equal([
      {
        slug: 'tag',
        name: 'Tag',
        width: 640,
        height: null,
        live: true,
        pollMs: 1000,
        updatedAt: 7,
        files: 2,
        styleSlug: 'team',
        styleName: 'Team',
      },
    ]);
  });

  it(`should give a null style name when the attached style is missing ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', 'gone', [])], []);

    expect(overlayListItems(store)[0].styleName).to.equal(null);
  });
});

describe('styleListItems', () => {
  it(`should describe each style with its file count, bytes and users ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('tag', 'Tag', 'team', [])],
      [style('team', 'Team', [file('style.css', 'b{}'), file('a.svg', '<svg/>')])],
    );

    expect(styleListItems(store)).to.deep.equal([
      { slug: 'team', name: 'Team', files: 2, bytes: 9, updatedAt: 8, usedBy: [{ slug: 'tag', name: 'Tag' }] },
    ]);
  });

  it(`should list no users for a style nobody uses ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', null, [])], [style('team', 'Team', [])]);

    expect(styleListItems(store)[0].usedBy).to.deep.equal([]);
  });
});
