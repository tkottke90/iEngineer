import type { OverlayListItem, OverlayMeta } from '@iracing-engineer/types';
import { apiFetch, apiSend } from './api';

// The overlay editor API (Docs/Specs/server-overlays-editor.md); the overlay list uses these
// (Docs/Specs/stream-control-overlay-list.md).

const BASE = '/api/v1/overlays';

/** Sends one request: GET without a body, the rest with a JSON body. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const request: Requester = <T>(method: string, path: string, body?: unknown) =>
  method === 'GET' ? apiFetch<T>(path) : apiSend<T>(method, path, body);

const overlayPath = (slug: string) => `${BASE}/${encodeURIComponent(slug)}`;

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
export function setOverlayLive(slug: string, live: boolean, send: Requester = request): Promise<OverlayMeta> {
  return send<OverlayMeta>('PATCH', overlayPath(slug), { live });
}
