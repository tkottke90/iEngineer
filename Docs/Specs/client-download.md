# Design: download the Windows client from the web app

**Status:** implemented 2026-12-22 on `feat/get-client`.
**Builds on:** `Docs/Specs/release-deployment.md` §4 (the installers each release attaches) and §2 (the major-version gate).
**Scope:** `apps/server`, `apps/frontend`, `packages/types`.

## Intent

A signed-in user who needs the desktop client should get it from the app they are already using, not by finding the GitHub Release. The account menu gets a **Get client** item. It opens a page with one panel that offers the setup `.exe` and the `.msi` as download buttons. The server fetches the files from the GitHub Release and streams them to the browser. The browser never talks to GitHub.

## Decisions

| Question                    | Decision                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which release               | Always the server's own version, tag `v{SERVER_VERSION}`. A client on another major is refused, so this one is always compatible. Once installed, the app's updater can move it forward.                                                                                                                                                                            |
| Who may download            | Signed-in users (`requireUser`). An open endpoint would let anyone use the server's bandwidth.                                                                                                                                                                                                                                                                      |
| How bytes reach the browser | Streamed through the server: fetch from GitHub, pipe to the response, store nothing. A file is 4–6 MB and downloads are rare, so caching (memory or disk) does not pay for itself. A 302 to GitHub was rejected: it fails for anyone who can reach the server but not GitHub.                                                                                       |
| Finding the assets          | One GitHub API call per release (`/repos/tkottke90/iEngineer/releases/tags/v{version}`), matching assets by suffix. File names come from Tauri's `productName`; matching by suffix means a rename does not break downloads.                                                                                                                                         |
| What the page shows         | The version, plus each file's name and size, from a metadata endpoint, so a file that is not in the release shows as unavailable before the user clicks.                                                                                                                                                                                                            |
| E2E                         | One User Workflow suite, `e2e/UserWorkflow/006-GetTheClient.ts`, against a fake GitHub (`e2e/Environment/fake-github.ts`) that the e2e server reaches through `GITHUB_API_URL`. The variable is not a config key: only the e2e run sets it. The suite follows the expected path only (menu, page, both downloads); the other states are covered by developer tests. |

`release-deployment.md` rejected proxying the updater feed (`latest.json`): the app fetches that itself. This design does not touch the updater.

## 1. The release lookup (`apps/server/src/entities/client-release.ts`)

`createClientRelease({ fetch, version, now, apiUrl? })` returns `{ get(): Promise<ReleaseAsset[]> }`, exe first. `fetch` and `now` are injected for tests. The server builds one instance at startup with the global `fetch`, `SERVER_VERSION`, `Date.now` and `GITHUB_API_URL` (unset outside the e2e run, which leaves GitHub's API).

- `RELEASE_REPO = 'tkottke90/iEngineer'`, the repo the updater already uses.
- `get()` calls `GET https://api.github.com/repos/${RELEASE_REPO}/releases/tags/v${version}` with `Accept: application/vnd.github+json` and a generic `User-Agent` (`iengineer-server`). It sends no token: the repo is public.
- It picks assets by name from the response's `assets[]`:

  | Kind  | Rule                        | `Content-Type` the server sends                 |
  | ----- | --------------------------- | ----------------------------------------------- |
  | `exe` | name ends with `-setup.exe` | `application/vnd.microsoft.portable-executable` |
  | `msi` | name ends with `.msi`       | `application/x-msi`                             |

  Everything else (`.sig` files, `latest.json`, the server tar, the deploy kit) is ignored. If more than one asset matches a kind, the first wins.

- Each asset found becomes `{ kind, name, size, url }`, where `url` is the asset's `browser_download_url`.
- Outcomes:
  - 200 → the assets found, which may be one kind or none.
  - 404 (the tag has no Release yet) → `[]`. To the caller, a missing Release and a Release without installers look the same.
  - Any other status, or a network error → rejects with a `ClientReleaseUnavailableError` (matched with the `isClientReleaseUnavailable` guard, not `instanceof`, following the repo's convention). So does a 200 whose body has no `assets` list (validated with zod at this boundary).
- **Cache:** a result with both kinds is kept for the life of the process, since the version never changes. A result missing a kind, or a rejection, is kept for 60 s and then asked again, so a refresh while CI is still attaching the installers picks them up soon. Concurrent callers share one in-flight request.

## 2. The routes (`apps/server/src/handlers/client-downloads.ts`)

`createClientDownloadsRouter({ requireUser, release, fetch, version })`, mounted in `routes/v1/index.ts` as `/api/v1/downloads` (not under `/clients`, which is the desktop registration API and takes desktop tokens). `router.use(requireUser)`.

**`GET /api/v1/downloads`** → `ClientDownloads` (new, in `packages/types`):

```ts
export type ClientDownloadKind = 'exe' | 'msi';
export interface ClientDownloadFile {
  kind: ClientDownloadKind;
  name: string; // e.g. "iRacing.Engineer_1.1.0_x64-setup.exe"
  size: number; // bytes
}
export interface ClientDownloads {
  version: string; // the server's version
  files: ClientDownloadFile[]; // the kinds in the release, exe first; [] when none
}
```

The GitHub `url` is never sent to the browser. A `ClientReleaseUnavailableError` → **502** `{ message, details: { code: 'upstream_unavailable' } }`.

**`GET /api/v1/downloads/:kind`**:

1. A `kind` other than `exe` or `msi` → **404** `{ message, details: { code: 'unknown_kind' } }`.
2. `release.get()` (usually cached). A `ClientReleaseUnavailableError` → **502** `upstream_unavailable`. If the kind is not among the assets → **404** `{ message, details: { code: 'not_published' } }`.
3. `fetch(asset.url, { redirect: 'follow', signal })`. GitHub answers with a redirect to its CDN, and `fetch` follows it. A response that is not 200 with a body, or a network error → **502** `upstream_unavailable`.
4. Set `Content-Type` (from the table in §1; GitHub labels both files `application/zip`), `Content-Length` (from the upstream response, when present), `Content-Disposition: attachment; filename="<name>"` and `Cache-Control: private`. Then `Readable.fromWeb(body).pipe(res)`.
5. An `AbortController` is tied to `res.on('close')`: if the user cancels, the GitHub transfer stops too. An upstream error mid-stream destroys `res`, and the browser marks the download as failed.

## 3. The menu item (`apps/frontend/src/components/layout/user-menu.tsx`)

A new first item in the `Account` list, above Preferences: **Get client**, with lucide's `Download` icon, `href="/get-client"`, and `onClick={close}` like Preferences.

## 4. The page (`apps/frontend/src/routes/get-client/get-client-page.tsx`)

Route `/get-client` → `GetClientPage`, registered in `app.tsx`.

Service `apps/frontend/src/services/downloads.service.ts`: `fetchClientDownloads(fetcher = apiFetch<ClientDownloads>)` calls `/api/v1/downloads`, in the same style as `app.service.ts`. The page loads it on mount and keeps a local signal: `loading | ready(ClientDownloads) | error`.

Inside `AppLayout`, one `ht-plate` section, centred (`mx-auto`, `max-w-xl`) like the join page, with the title (`ht-plate-title`) **Get the client**.

Under the title, in every state, a muted paragraph says what the client is: it runs on the PC the user races on, next to iRacing, and sends their car's telemetry to this server, so the team follows laps, fuel and pit stops live in Race Control and stream overlays stay up to date; if the user allows it in the client's settings, Race Control can also switch iRacing's camera on that PC, and by default never while they are in the car (`Docs/Specs/contracts/camera.md`); once installed and signed in, the user's sessions show up on their own. Below it, by state:

| State              | Content                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| loading            | "Loading…" (muted, as on the Preferences pages)                                                                                                                                                                                                                                                                    |
| ready, both files  | A **Windows** heading (`h2`), then two equal-width buttons, side by side from `sm` up and stacked on a phone: **Executable (.exe)** and **Installer (.msi)**, each with its label on the left and its size on the right (MB, one decimal: `4.1 MB`). No file names: the browser saves each under its Release name. |
| ready, one file    | As above; the missing kind's button is shown disabled, with "Not yet available" in place of the size.                                                                                                                                                                                                              |
| ready, `files: []` | "Version {version} has no installers yet. Try again in a few minutes." No buttons.                                                                                                                                                                                                                                 |
| error              | "Couldn't reach GitHub to find the installers." and a **Try again** button that loads again.                                                                                                                                                                                                                       |

Each enabled button is a link styled as a button: `<a href="/api/v1/downloads/{kind}" download>`. The browser handles the download itself: it sends the session cookie, shows its own progress, and nothing is buffered in JavaScript. A disabled button is a `<button disabled>`, not a link.

## 5. Tests

**Server (Mocha):**

- Unit, `entities/client-release.test.ts`, with `fetch` and `now` stubbed:
  - it picks `exe` and `msi` by suffix and ignores `.sig`, `latest.json` and the tars;
  - a release with one installer gives one file;
  - a 404 gives `files: []`;
  - a 500 or a network error rejects with an upstream error;
  - a complete result is not fetched again; an incomplete result or a failure is fetched again after 60 s, but not before;
  - two concurrent `get()` calls make one request.
- Orchestration, `handlers/client-downloads.test.ts` (`release` and `fetch` stubbed; the JSON paths run through `test/helpers/router-harness.ts`, the streaming paths on a real Express app bound to 127.0.0.1, which a sandbox that blocks local binding refuses):
  - 401 without a user, on both routes;
  - the metadata shape, with no `url` in the body;
  - 502 on an upstream error;
  - a download streams the body with the right `Content-Type`, `Content-Length`, `Content-Disposition` and `Cache-Control`;
  - `unknown_kind` and `not_published` give 404;
  - an upstream non-200 gives 502;
  - closing the client connection aborts the upstream `fetch` signal.

**Frontend (Vitest):**

- `user-menu.test.tsx`: the menu holds a **Get client** link to `/get-client`.
- `routes/get-client/get-client-page.test.tsx`, with the service stubbed:
  - both links have the right `href` and the `download` attribute, and show only their labels and sizes, under a **Windows** heading;
  - a missing kind shows a disabled button;
  - `files: []` shows the no-installers message;
  - an error shows **Try again**, which loads again.
- `services/downloads.service.test.ts`: it calls `/api/v1/downloads`.

**E2E (Playwright):** `UserWorkflow/006-GetTheClient.ts` opens the account menu, chooses **Get client**, checks the version, names and sizes, and downloads both installers. It checks each saved file's name, size and format signature. GitHub is the fake, which redirects each download to a "CDN" path as github.com does, so the server's redirect handling runs too.

## 6. Docs

- `release-deployment.md` §4 gets one line: the web app's **Get client** page offers the server's own version of the installers (this document).
- No contract in `Docs/Specs/contracts/` changes. This is a new, additive API that only the browser uses: a MINOR change.
