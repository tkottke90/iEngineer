import { expect } from 'chai';
import { TestTypes } from '../../../test/helpers/test-types.js';
import { grants } from '../../../test/helpers/grants.js';
import { ENTRY_TEMPLATE, kindOf } from './files.js';
import type { Grants, OverlayBundle, OverlayFile, OverlayStore, StyleBundle } from './store.js';
import {
  editorFiles,
  ownershipOf,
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

const ANA = { id: 3, displayName: 'Ana', publicId: 'a000000000000003' };
const BEN = { id: 4, displayName: 'Ben', publicId: 'b000000000000004' };
const AS_ANA = { id: 3, groups: [] };
const AS_BEN = { id: 4, groups: ['crew'] };

function overlay(
  slug: string,
  name: string,
  stylePath: string | null,
  files: OverlayFile[],
  owned: Grants = grants(ANA),
): OverlayBundle {
  return {
    meta: {
      id: 1,
      slug,
      // Fixtures use the slug as the path: the helpers only pass paths through.
      path: slug,
      name,
      width: 640,
      height: null,
      pollMs: 1000,
      live: true,
      stylePath,
      createdAt: 0,
      updatedAt: 7,
    },
    files: new Map(files.map((f) => [f.path, f])),
    grants: owned,
    styleId: null,
  };
}

function style(
  slug: string,
  name: string,
  files: OverlayFile[],
  owned: Grants = grants(ANA),
): StyleBundle {
  return {
    meta: { id: 9, slug, path: slug, name, createdAt: 0, updatedAt: 8 },
    files: new Map(files.map((f) => [f.path, f])),
    grants: owned,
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
    overlaysUsing: (slug: string) =>
      overlays.filter((b) => b.meta.stylePath === slug).map((b) => b.meta),
  } as unknown as OverlayStore;
}

describe('toEditorFiles', () => {
  it(`should put the entry file first, then sort by path ${TestTypes.UNIT}`, () => {
    const files = toEditorFiles(
      [file('b.css', ''), file(ENTRY_TEMPLATE, ''), file('a.css', '')],
      ENTRY_TEMPLATE,
    );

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
    const store = storeOf(
      [overlay('tag', 'Tag', null, [file('style.css', ''), file('index.njk', '')])],
      [],
    );

    expect(editorFiles(store, 'tag').map((f) => f.path)).to.deep.equal(['index.njk', 'style.css']);
  });
});

describe('styleFiles', () => {
  it(`should list a style's files with style.css first ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [],
      [style('team', 'Team', [file('a.svg', '<svg/>'), file('style.css', '')])],
    );

    expect(styleFiles(store, 'team').map((f) => f.path)).to.deep.equal(['style.css', 'a.svg']);
  });
});

describe('ownershipOf', () => {
  it(`should give the owner the viewers ${TestTypes.UNIT}`, () => {
    expect(ownershipOf(grants(ANA, { users: [BEN], groups: ['crew'] }), AS_ANA)).to.deep.equal({
      owner: ANA,
      access: 'owner',
      viewers: { users: [BEN], groups: ['crew'] },
    });
  });

  it(`should give a viewer the owner without the viewers ${TestTypes.UNIT}`, () => {
    expect(ownershipOf(grants(ANA, { users: [BEN], groups: ['crew'] }), AS_BEN)).to.deep.equal({
      owner: ANA,
      access: 'viewer',
    });
  });

  it(`should return null for a caller with no access ${TestTypes.UNIT}`, () => {
    expect(ownershipOf(grants(ANA), AS_BEN)).to.equal(null);
  });
});

describe('styleOptions', () => {
  it(`should offer the caller's styles with their owner and access ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [])]);

    expect(styleOptions(store, AS_ANA)).to.deep.equal([
      { path: 'team', name: 'Team', owner: ANA, access: 'owner' },
    ]);
  });

  it(`should offer a style shared with the caller as a viewer ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [], grants(ANA, { groups: ['crew'] }))]);

    expect(styleOptions(store, AS_BEN)).to.deep.equal([
      { path: 'team', name: 'Team', owner: ANA, access: 'viewer' },
    ]);
  });

  it(`should leave out a style the caller cannot view ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [])]);

    expect(styleOptions(store, AS_BEN)).to.deep.equal([]);
  });

  it(`should keep the attached style the caller cannot view, with null access ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [])]);

    expect(styleOptions(store, AS_BEN, 'team')).to.deep.equal([
      { path: 'team', name: 'Team', owner: ANA, access: null },
    ]);
  });
});

describe('previewTargets', () => {
  it(`should list overlays using the style first ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('board', 'Board', null, []), overlay('tag', 'Tag', 'team', [])],
      [],
    );

    expect(previewTargets(store, 'team', AS_ANA).map((t) => t.path)).to.deep.equal([
      'tag',
      'board',
    ]);
  });

  it(`should mark which overlays have the style attached ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', 'team', [])], []);

    expect(previewTargets(store, 'team', AS_ANA)).to.deep.equal([
      { path: 'tag', name: 'Tag', width: 640, height: null, attached: true },
    ]);
  });

  it(`should leave out overlays the caller cannot see ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', 'team', [])], []);

    expect(previewTargets(store, 'team', AS_BEN)).to.deep.equal([]);
  });
});

describe('overlayListItems', () => {
  it(`should describe each overlay with its file count, style name, owner and access ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('tag', 'Tag', 'team', [file('index.njk', ''), file('style.css', '')])],
      [style('team', 'Team', [])],
    );

    expect(overlayListItems(store, AS_ANA)).to.deep.equal([
      {
        slug: 'tag',
        name: 'Tag',
        width: 640,
        height: null,
        live: true,
        pollMs: 1000,
        updatedAt: 7,
        files: 2,
        path: 'tag',
        stylePath: 'team',
        styleName: 'Team',
        owner: ANA,
        access: 'owner',
      },
    ]);
  });

  it(`should give a null style name when the attached style is missing ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', 'gone', [])], []);

    expect(overlayListItems(store, AS_ANA)[0].styleName).to.equal(null);
  });

  it(`should list only the overlays the caller owns or views ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [
        overlay('mine', 'Mine', null, [], grants(BEN)),
        overlay('shared', 'Shared', null, [], grants(ANA, { users: [BEN] })),
        overlay('hidden', 'Hidden', null, []),
        overlay('unowned', 'Unowned', null, [], grants()),
      ],
      [],
    );

    expect(overlayListItems(store, AS_BEN).map((o) => [o.slug, o.access])).to.deep.equal([
      ['mine', 'owner'],
      ['shared', 'viewer'],
    ]);
  });
});

describe('styleListItems', () => {
  it(`should describe each style with its file count, bytes, users, owner and access ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('tag', 'Tag', 'team', [])],
      [style('team', 'Team', [file('style.css', 'b{}'), file('a.svg', '<svg/>')])],
    );

    expect(styleListItems(store, AS_ANA)).to.deep.equal([
      {
        slug: 'team',
        name: 'Team',
        files: 2,
        bytes: 9,
        updatedAt: 8,
        path: 'team',
        usedBy: [{ path: 'tag', name: 'Tag' }],
        owner: ANA,
        access: 'owner',
      },
    ]);
  });

  it(`should list no users for a style nobody uses ${TestTypes.UNIT}`, () => {
    const store = storeOf([overlay('tag', 'Tag', null, [])], [style('team', 'Team', [])]);

    expect(styleListItems(store, AS_ANA)[0].usedBy).to.deep.equal([]);
  });

  it(`should name only the users the caller can see ${TestTypes.UNIT}`, () => {
    const store = storeOf(
      [overlay('tag', 'Tag', 'team', []), overlay('board', 'Board', 'team', [], grants(BEN))],
      [style('team', 'Team', [], grants(ANA, { users: [BEN] }))],
    );

    expect(styleListItems(store, AS_BEN)[0].usedBy).to.deep.equal([
      { path: 'board', name: 'Board' },
    ]);
  });

  it(`should leave out styles the caller cannot view ${TestTypes.UNIT}`, () => {
    const store = storeOf([], [style('team', 'Team', [])]);

    expect(styleListItems(store, AS_BEN)).to.deep.equal([]);
  });
});
