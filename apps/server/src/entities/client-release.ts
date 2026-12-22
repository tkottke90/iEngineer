import type { ClientDownloadKind } from '@iracing-engineer/types';
import { z } from 'zod';

// The Windows client's installers on the GitHub Release of the server's own version (Docs/Specs/client-download.md §1).

/** The repo the release workflow attaches the installers to, and the updater reads `latest.json` from. */
export const RELEASE_REPO = 'tkottke90/iEngineer';

/**
 * Each installer, matched by the end of its asset name. The names start with Tauri's `productName`, so matching the
 * suffix survives a rename. GitHub labels both `application/zip`; these are the types the server sends instead.
 */
export const ASSET_KINDS: readonly {
  kind: ClientDownloadKind;
  suffix: string;
  contentType: string;
}[] = [
  {
    kind: 'exe',
    suffix: '-setup.exe',
    contentType: 'application/vnd.microsoft.portable-executable',
  },
  { kind: 'msi', suffix: '.msi', contentType: 'application/x-msi' },
];

/** How long a lookup that is missing an installer, or failed, is kept before GitHub is asked again. */
const RETRY_MS = 60_000;

export interface ReleaseAsset {
  kind: ClientDownloadKind;
  name: string;
  size: number;
  /** The asset's `browser_download_url`; never sent to the browser. */
  url: string;
}

const GitHubAsset = z.object({
  name: z.string(),
  size: z.number(),
  browser_download_url: z.string(),
});
type GitHubAsset = z.infer<typeof GitHubAsset>;
const GitHubRelease = z.object({ assets: z.array(GitHubAsset) });

export const GITHUB_API = 'https://api.github.com';

/** `apiUrl` stands in for GitHub's API: the e2e run points it at a fake GitHub (`GITHUB_API_URL`). */
export function releaseApiUrl(version: string, apiUrl: string = GITHUB_API): string {
  return `${apiUrl.replace(/\/+$/, '')}/repos/${RELEASE_REPO}/releases/tags/v${version}`;
}

/** The installers among a release's assets, exe first; the first asset of each kind wins. */
export function pickAssets(assets: readonly GitHubAsset[]): ReleaseAsset[] {
  return ASSET_KINDS.flatMap(({ kind, suffix }) => {
    const found = assets.find((a) => a.name.endsWith(suffix));
    return found
      ? [{ kind, name: found.name, size: found.size, url: found.browser_download_url }]
      : [];
  });
}

/** GitHub could not be asked, or answered with something other than the release or a 404. */
export class ClientReleaseUnavailableError extends Error {
  readonly isClientReleaseUnavailable = true;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ClientReleaseUnavailableError';
  }
}

// A marker property, not instanceof: a class from a reloaded module is a different class.
export function isClientReleaseUnavailable(e: unknown): e is ClientReleaseUnavailableError {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { isClientReleaseUnavailable?: unknown }).isClientReleaseUnavailable === true
  );
}

export interface ClientReleaseDeps {
  fetch: typeof globalThis.fetch;
  /** The server's version: its Release is `v<version>`. */
  version: string;
  /** GitHub's API unless set. */
  apiUrl?: string;
  now: () => number;
}

export interface ClientRelease {
  /** The installers on the version's Release, exe first; empty while the Release or its installers are missing. */
  get(): Promise<ReleaseAsset[]>;
}

export function createClientRelease({
  fetch,
  version,
  now,
  apiUrl,
}: ClientReleaseDeps): ClientRelease {
  // The server's version never changes, so an answer with both installers is final. Anything less is kept briefly:
  // a refresh while CI is still attaching the installers picks them up soon, far under the API's hourly limit.
  let cached: { at: number; result: Promise<ReleaseAsset[]>; final: boolean } | null = null;

  const lookup = async (): Promise<ReleaseAsset[]> => {
    let response: Response;
    try {
      response = await fetch(releaseApiUrl(version, apiUrl), {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'iengineer-server' },
      });
    } catch (cause) {
      throw new ClientReleaseUnavailableError('GitHub could not be reached', { cause });
    }
    if (response.status === 404) return [];
    if (!response.ok) {
      throw new ClientReleaseUnavailableError(`GitHub answered ${response.status}`);
    }
    const body = GitHubRelease.safeParse(await response.json().catch(() => null));
    if (!body.success) {
      throw new ClientReleaseUnavailableError('GitHub answered with an unexpected release');
    }
    return pickAssets(body.data.assets);
  };

  return {
    get() {
      if (cached && (cached.final || now() - cached.at < RETRY_MS)) return cached.result;
      const entry = { at: now(), result: lookup(), final: false };
      cached = entry;
      entry.result.then(
        (files) => {
          entry.final = files.length === ASSET_KINDS.length;
        },
        () => undefined,
      );
      return entry.result;
    },
  };
}
