import type {
  EditorData,
  EditorFile,
  OverlayListItem,
  OverlayMeta,
  OverlayUrl,
  PreviewResult,
  AgentChange,
  Restored,
} from '@iracing-engineer/types';
import { apiFetch, apiSend, apiUpload } from './api';
import type { ExposedMetric } from './metrics.service';

// The overlay editor API (Docs/Specs/server-overlays-editor.md); the overlay list uses these
// (Docs/Specs/stream-control-overlay-list.md).

const BASE = '/api/v1/overlays';

/** Sends one request: GET without a body, the rest with a JSON body. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export const request: Requester = <T>(method: string, path: string, body?: unknown) =>
  method === 'GET' ? apiFetch<T>(path) : apiSend<T>(method, path, body);

const segments = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/**
 * A bundle's URL and its files' URLs under an API base (overlays and styles share the shape). A bundle is named by its
 * path, `<owner public id>/<slug>` (Docs/Specs/overlay-public-urls.md); each segment is encoded, the slashes kept.
 */
export function bundlePaths(base: string) {
  const bundle = (path: string) => `${base}/${segments(path)}`;
  // A file path keeps its slashes: the routes are `/files/*path` and `/raw/*path`.
  const file = (path: string, file: string) => `${bundle(path)}/files/${segments(file)}`;
  const raw = (path: string, file: string) => `${bundle(path)}/raw/${segments(file)}`;
  return { bundle, file, raw };
}

const { bundle: overlayPath, file: filePath, raw: rawPath } = bundlePaths(BASE);

/** Where the editor loads an overlay's saved file (an image, a font). */
export const overlayFileUrl = rawPath;

/**
 * The caller's own OBS URL for an overlay: its path (`/o/<path>/<key>/`), and the full URL when the server knows its
 * public address (Docs/Specs/overlay-public-url-origin.md).
 */
export function getOverlayUrl(path: string, send: Requester = request): Promise<OverlayUrl> {
  return send<OverlayUrl>('PUT', `${overlayPath(path)}/url`);
}

/** Replaces the caller's OBS URL for an overlay: the old one stops working. */
export function resetOverlayUrl(path: string, send: Requester = request): Promise<OverlayUrl> {
  return send<OverlayUrl>('POST', `${overlayPath(path)}/url/reset`);
}

/** Who to share an overlay or style with: users by id, OIDC groups by name (Docs/Specs/overlay-ownership.md). */
export interface ViewerSet {
  userIds: number[];
  groups: string[];
}

export interface NewOverlay {
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
}

export async function listOverlays(send: Requester = request): Promise<OverlayListItem[]> {
  return (await send<{ overlays: OverlayListItem[] }>('GET', BASE)).overlays;
}

/** Creates an overlay with the starter files. */
export function createOverlay(input: NewOverlay, send: Requester = request): Promise<OverlayMeta> {
  return send<OverlayMeta>('POST', BASE, input);
}

/** Copies an overlay and all its files under a new slug and name. */
export function duplicateOverlay(
  slug: string,
  copy: { newSlug: string; newName: string },
  send: Requester = request,
): Promise<OverlayMeta> {
  return send<OverlayMeta>('POST', `${overlayPath(slug)}/duplicate`, copy);
}

/** Deletes an overlay and all its files. */
export async function deleteOverlay(slug: string, send: Requester = request): Promise<void> {
  await send<void>('DELETE', overlayPath(slug));
}

/** Turns an overlay's live data on or off. */
export function setOverlayLive(
  slug: string,
  live: boolean,
  send: Requester = request,
): Promise<OverlayMeta> {
  return send<OverlayMeta>('PATCH', overlayPath(slug), { live });
}

/** Replaces who an overlay is shared with (the owner only); answers the overlay. */
export function setOverlayViewers(
  slug: string,
  viewers: ViewerSet,
  send: Requester = request,
): Promise<OverlayMeta> {
  return send<OverlayMeta>('PUT', `${overlayPath(slug)}/viewers`, viewers);
}

/** An overlay with its files and the styles it can attach. */
export function getOverlay(slug: string, send: Requester = request): Promise<EditorData> {
  return send<EditorData>('GET', overlayPath(slug));
}

export interface FileSave {
  content: string;
  /** The etag the edit started from; null for a new file. */
  expectedEtag: string | null;
  /** Save over a newer version (after a conflict). */
  force?: boolean;
}

export function saveFile(
  slug: string,
  path: string,
  save: FileSave,
  send: Requester = request,
): Promise<EditorFile> {
  return send<EditorFile>('PUT', filePath(slug, path), save);
}

/** Renames a file; answers the overlay's files. */
export function renameFile(
  slug: string,
  from: string,
  to: string,
  send: Requester = request,
): Promise<EditorFile[]> {
  return send<EditorFile[]>('PATCH', filePath(slug, from), { to });
}

/** Deletes a file; answers the overlay's files. */
export function deleteFile(
  slug: string,
  path: string,
  send: Requester = request,
): Promise<EditorFile[]> {
  return send<EditorFile[]>('DELETE', filePath(slug, path));
}

/** The files an agent changed that can still be restored (the owner only). */
export async function getAgentChanges(
  slug: string,
  send: Requester = request,
): Promise<AgentChange[]> {
  return (await send<{ changes: AgentChange[] }>('GET', `${overlayPath(slug)}/backups`)).changes;
}

/** Puts back what was last saved by hand: one file, or every file an agent changed. */
export function restoreFiles(
  slug: string,
  path?: string,
  send: Requester = request,
): Promise<Restored<EditorFile>> {
  return send<Restored<EditorFile>>('POST', `${overlayPath(slug)}/restore`, path ? { path } : {});
}

export type Uploader = <T>(path: string, form: FormData) => Promise<T>;

/** Uploads files (same-named files are replaced), optionally into a folder. */
export function uploadFiles(
  slug: string,
  files: File[],
  dir?: string,
  upload: Uploader = apiUpload,
): Promise<{ saved: { path: string; size: number; etag: string }[] }> {
  const form = new FormData();
  for (const file of files) form.append('file', file, file.name);
  if (dir) form.append('dir', dir);
  return upload(`${overlayPath(slug)}/files`, form);
}

/** Renders the overlay with unsaved file buffers layered over its saved files. */
export function previewOverlay(
  slug: string,
  buffers: Record<string, string>,
  previewId?: string,
  send: Requester = request,
): Promise<PreviewResult> {
  return send<PreviewResult>(
    'POST',
    `${overlayPath(slug)}/preview`,
    previewId ? { buffers, previewId } : { buffers },
  );
}

export interface SettingsPatch {
  slug?: string;
  name?: string;
  width?: number | null;
  height?: number | null;
  pollMs?: number;
  live?: boolean;
  /** The style to attach, by path; null detaches. */
  stylePath?: string | null;
}

export function updateSettings(
  slug: string,
  patch: SettingsPatch,
  send: Requester = request,
): Promise<OverlayMeta> {
  return send<OverlayMeta>('PATCH', overlayPath(slug), patch);
}

export type DataSource = 'live' | 'sample';

/** One read of the overlay data feed: new data, nothing new since `since`, or no live session. */
export type OverlayDataRead =
  | { kind: 'data'; data: unknown; version: number }
  | { kind: 'unchanged' }
  | { kind: 'no-live' };

/**
 * Reads the data overlays render from (Docs/Specs/contracts/overlays.md), through the editor API: the public feed sits
 * behind each overlay's OBS key. Throws when the server cannot be reached or answers anything else.
 */
export async function readOverlayData(
  source: DataSource,
  since: number | null,
  /** The overlay being edited (`owner/slug`): its owner's metrics come with the data. */
  overlay: string | null = null,
  fetcher: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<OverlayDataRead> {
  const params = new URLSearchParams();
  if (since !== null) params.set('since', String(since));
  if (source === 'sample') params.set('source', 'sample');
  if (overlay) params.set('overlay', overlay);
  const query = params.toString();
  const response = await fetcher(`${BASE}/_data${query ? `?${query}` : ''}`, { cache: 'no-store' });
  if (response.status === 204) return { kind: 'unchanged' };
  if (response.status === 503) return { kind: 'no-live' };
  if (!response.ok) throw new Error(`${BASE}/_data answered ${response.status}`);
  const body = (await response.json()) as { dataVersion?: unknown; data?: unknown };
  return {
    kind: 'data',
    data: body.data ?? null,
    version: typeof body.dataVersion === 'number' ? body.dataVersion : 0,
  };
}

/**
 * The overlay owner's own metrics, which its template can read besides the built-ins (Docs/Specs/metric-builder.md §5).
 * A malformed row is left out.
 */
export async function listOverlayMetrics(
  path: string,
  fetcher = apiFetch,
): Promise<ExposedMetric[]> {
  const body = await fetcher<{ metrics?: unknown } | null>(`${BASE}/${path}/metrics`);
  if (!Array.isArray(body?.metrics)) return [];
  return body.metrics.flatMap((m: unknown) => {
    const r = m as { name?: unknown; slug?: unknown; shape?: unknown; playerOnly?: unknown } | null;
    if (typeof r?.name !== 'string' || typeof r.slug !== 'string' || !r.slug) return [];
    return [
      {
        name: r.name,
        slug: r.slug,
        series: r.shape === 'series',
        playerOnly: r.playerOnly === true,
      },
    ];
  });
}
