// Ported from apps/hub-server/src/overlays/editor-api.ts and the list loaders of src/pages/{overlays,styles}/list.server.ts
// (Docs/Specs/server-overlays-editor.md). The action envelope (run, str) and the runtime lookup (requireStore) are gone:
// errors are HTTPErrors, and the store comes from OverlayService.requireStore.
import type {
  EditorData,
  EditorFile,
  Ownership,
  PreviewResult,
  PreviewTarget,
  StyleEditorData,
  StyleListItem,
  StyleOption,
} from '@iracing-engineer/types';
import { accessOf, type Caller } from './access.js';
import { ENTRY_TEMPLATE, STYLE_ENTRY, kindOf, OverlayError } from './files.js';
import { servedFromPreview, type PreviewInput, type PreviewStore } from './previews.js';
import { isRenderError, type OverlayRenderer, type RenderErrorInfo } from './render.js';
import { sampleContext } from './sample.js';
import type { ExposedMetric } from './metrics/types.js';
import type { Grants, OverlayFile, OverlayStore } from './store.js';

// Shared with the frontend's overlay and style editors.
export type {
  EditorData,
  EditorFile,
  PreviewResult,
  PreviewTarget,
  StyleEditorData,
  StyleListItem,
  StyleOption,
};

/** Files as the editor sees them: text inline, the entry file first. */
export function toEditorFiles(files: Iterable<OverlayFile>, entry: string): EditorFile[] {
  return [...files]
    .map((f) => {
      const text = kindOf(f.path)?.text ?? false;
      return {
        path: f.path,
        contentType: f.contentType,
        size: f.size,
        etag: f.etag,
        text,
        content: text ? f.content.toString('utf8') : null,
        updatedAt: f.updatedAt,
      };
    })
    .sort((a, b) => (a.path === entry ? -1 : b.path === entry ? 1 : a.path.localeCompare(b.path)));
}

export function editorFiles(store: OverlayStore, path: string): EditorFile[] {
  return toEditorFiles(store.require(path).files.values(), ENTRY_TEMPLATE);
}

export function styleFiles(store: OverlayStore, path: string): EditorFile[] {
  return toEditorFiles(store.requireStyle(path).files.values(), STYLE_ENTRY);
}

const ownerOf = (grants: Grants) =>
  grants.ownerId === null
    ? null
    : {
        id: grants.ownerId,
        displayName: grants.ownerName ?? '',
        publicId: grants.ownerPublicId ?? '',
      };

/**
 * The caller's view of who owns an item: the owner, the caller's role, and the viewers for the owner only. Null when
 * the caller has no access.
 */
export function ownershipOf(grants: Grants, caller: Caller): Ownership | null {
  const access = accessOf(caller, grants);
  if (!access) return null;
  if (access === 'viewer') return { owner: ownerOf(grants), access };
  return {
    owner: ownerOf(grants),
    access,
    viewers: {
      users: grants.viewers.users.map((u) => ({ ...u })),
      groups: [...grants.viewers.groups],
    },
  };
}

/** A stored record with the caller's ownership; only call it for an item the caller can access. */
export function withOwnership<T extends object>(
  record: T,
  grants: Grants,
  caller: Caller,
): T & Ownership {
  const ownership = ownershipOf(grants, caller);
  if (!ownership) throw new Error('withOwnership called without access');
  return { ...record, ...ownership };
}

/** True when the caller may see this overlay. */
export const canSeeOverlay = (store: OverlayStore, path: string, caller: Caller): boolean => {
  const grants = store.get(path)?.grants;
  return grants !== undefined && accessOf(caller, grants) !== null;
};

/** The styles the caller can attach, plus the attached one even when the caller cannot view it. */
export function styleOptions(
  store: OverlayStore,
  caller: Caller,
  attachedPath: string | null = null,
): StyleOption[] {
  return store.listStyles().flatMap((s) => {
    const grants = store.getStyle(s.path)!.grants;
    const access = accessOf(caller, grants);
    if (!access && s.path !== attachedPath) return [];
    return [{ path: s.path, name: s.name, owner: ownerOf(grants), access }];
  });
}

/** The overlays the caller can see, to preview a style with; those using the style first. */
export function previewTargets(
  store: OverlayStore,
  stylePath: string,
  caller: Caller,
): PreviewTarget[] {
  return store
    .list()
    .filter((m) => canSeeOverlay(store, m.path, caller))
    .map((m) => ({
      path: m.path,
      name: m.name,
      width: m.width,
      height: m.height,
      attached: m.stylePath === stylePath,
    }))
    .sort((a, b) => Number(b.attached) - Number(a.attached));
}

// Shared with the frontend's overlay list.
import type { OverlayListItem } from '@iracing-engineer/types';
export type { OverlayListItem };

/** The overlays the caller owns or views. */
export function overlayListItems(store: OverlayStore, caller: Caller): OverlayListItem[] {
  return store.list().flatMap((m) => {
    const grants = store.get(m.path)!.grants;
    const access = accessOf(caller, grants);
    if (!access) return [];
    return [
      {
        slug: m.slug,
        path: m.path,
        name: m.name,
        width: m.width,
        height: m.height,
        live: m.live,
        pollMs: m.pollMs,
        updatedAt: m.updatedAt,
        files: store.get(m.path)?.files.size ?? 0,
        stylePath: m.stylePath,
        styleName: store.getStyle(m.stylePath)?.meta.name ?? null,
        owner: ownerOf(grants),
        access,
      },
    ];
  });
}

/** The styles the caller owns or views; `usedBy` names only the overlays the caller can see. */
export function styleListItems(store: OverlayStore, caller: Caller): StyleListItem[] {
  return store.listStyles().flatMap((m) => {
    const style = store.getStyle(m.path)!;
    const access = accessOf(caller, style.grants);
    if (!access) return [];
    const files = [...style.files.values()];
    return [
      {
        slug: m.slug,
        path: m.path,
        name: m.name,
        files: files.length,
        bytes: files.reduce((n, f) => n + f.size, 0),
        updatedAt: m.updatedAt,
        usedBy: store
          .overlaysUsing(m.path)
          .filter((o) => canSeeOverlay(store, o.path, caller))
          .map((o) => ({ path: o.path, name: o.name })),
        owner: ownerOf(style.grants),
        access,
      },
    ];
  });
}

/** Attaching a style needs access to it; keeping the attached one does not. */
export function requireAttachableStyle(
  store: OverlayStore,
  caller: Caller,
  overlayPath: string,
  stylePath: string | null | undefined,
): void {
  if (!stylePath || stylePath === store.require(overlayPath).meta.stylePath) return;
  const grants = store.getStyle(stylePath)?.grants;
  if (!grants || !accessOf(caller, grants))
    throw new OverlayError('invalid', `Style "${stylePath}" does not exist`);
}

export interface PreviewDeps {
  store: OverlayStore;
  previews: PreviewStore;
  renderer: Pick<OverlayRenderer, 'render'>;
  metricsList: (ownerId: number | null) => Promise<ExposedMetric[]>;
}

/**
 * Stores unsaved buffers as a preview and renders them once with sample data to find template errors. Access is the
 * caller's to check first.
 */
export async function renderPreview(
  deps: PreviewDeps,
  input: PreviewInput,
  previewId?: string,
): Promise<PreviewResult> {
  const bundle = deps.store.require(input.path);
  const style = input.style ? deps.store.requireStyle(input.style.path) : undefined;
  const session = deps.previews.put(input, previewId);
  let error: RenderErrorInfo | null = null;
  try {
    await deps.renderer.render(
      servedFromPreview(session, bundle, style).source,
      sampleContext(0, Date.now(), await deps.metricsList(bundle.grants.ownerId)),
    );
  } catch (err) {
    if (!isRenderError(err)) throw err;
    error = err.info;
  }
  return { id: session.id, url: `/o/_preview/${session.id}/`, error };
}
