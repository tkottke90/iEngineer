import type { ClientDownloadKind, ClientDownloads } from '@iracing-engineer/types';
import { apiFetch } from './api';

// The Windows client's installers, served by the server from its own Release (Docs/Specs/client-download.md).

export function fetchClientDownloads(
  fetcher = apiFetch<ClientDownloads>,
): Promise<ClientDownloads> {
  return fetcher('/api/v1/downloads');
}

/** Where the browser downloads an installer; the server streams it with the session cookie checked. */
export function downloadUrl(kind: ClientDownloadKind): string {
  return `/api/v1/downloads/${kind}`;
}
