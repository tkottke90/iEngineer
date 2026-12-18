# Design: the public address in overlay URLs

**Status:** Implemented 2026-12-16 on `feat/overlay-public-url-origin` (results and deviations at the end).
**Scope:** `apps/server` (config, one route, the URL routes' answer), `packages/types`, `apps/frontend` (the masked URL and Copy URL).
**Builds on:** `Docs/Specs/overlay-public-urls.md` (keyed OBS URLs, Copy URL).

## Intent

Copy URL puts the browser's own address in front of the path the server returns. The copied OBS URL therefore depends on how the app was opened:

- `http://localhost:5173` in dev;
- a LAN IP;
- the public domain.

Only the public domain works for OBS on another machine.

A server-wide setting names the public address. When it is set, the masked URL and the copied URL use it however the app was reached. When it is unset, they keep using the browser's address.

## Non-goals

- Full addresses inside overlay pages. Their paths stay host-free (`/o/…`, `_style/…`), so a page works at whatever address OBS reached it.
- Serving the app under a path prefix (`example.com/iengineer/`).
- Moving auth's `callbackUrl` and `redirectUrl` onto the new setting. That is a later change.

## 1. Config

- `api.publicUrl`: optional, in the `api` section (`src/types/config.ts`).
- Accepted: an `http` or `https` URL with no path (a bare `/` is fine), query or fragment. It is stored as its origin, so `https://iengineer.example.com/` becomes `https://iengineer.example.com`.
- Anything else fails config validation at startup, as other settings do.
- It can come from an environment variable through the config file's `${…}` interpolation.
- `publicUrlOf(config)` in `src/config.ts` returns the origin, or `null` when unset.

## 2. Server

| Route                                                | Needs     | Answer                                              |
| ---------------------------------------------------- | --------- | --------------------------------------------------- |
| `GET /api/v1/app`                                    | signed in | `{ publicUrl: string \| null }` (`handlers/app.ts`) |
| `PUT /api/v1/overlays/<public id>/<slug>/url`        | viewer    | `{ path, url }`                                     |
| `POST /api/v1/overlays/<public id>/<slug>/url/reset` | viewer    | `{ path, url }`                                     |

- `path` is `/o/<public id>/<slug>/<key>/`, as today.
- `url` is `publicUrl + path`, or `null` when `api.publicUrl` is unset.
- Overlay pages, previews and the editor's raw files are unchanged.

## 3. Types

`packages/types`:

- `AppConfig { publicUrl: string | null }`;
- `OverlayUrl { path: string; url: string | null }`.

## 4. Frontend

- **`services/app.service.ts`:**
  - `getAppConfig()`, fetched once and shared;
  - `usePublicUrl()`, a signal that is `null` until the answer arrives and stays `null` when the request fails.
- **The masked URL:** `maskedOverlayUrl(path, origin)` uses `publicUrl ?? location.origin`. Until the setting arrives it shows the browser's address.
- **Copy URL:** copies `url ?? location.origin + path`, from the answer of the request made on the press.
- **Failure:** when `/api/v1/app` fails, the masked URL keeps the browser's address. Copy URL is unaffected.

## 5. Testing

### Server (Mocha, tagged)

- **The config schema:**
  - accepts `https://x.example`;
  - keeps only the origin of `https://x.example/`;
  - refuses a path, a query, a fragment, and a non-http scheme;
  - allows it to be missing.
- **`publicUrlOf`.**
- **`GET /app`:** with the setting and without it.
- **`/url` and `/url/reset`:** `url` with the setting and `null` without it.

### Frontend (Vitest)

- The app service: fetched once, and `null` after a failure.
- The masked URL: the public origin when set, the browser's when unset.
- Copy URL: copies `url` when present, and `origin + path` when it is `null`.
- The editor and card tests, updated for `{ path, url }`.

### Browser

The harness with `api.publicUrl` set to an address other than the browser's:

- the masked URL shows the configured address;
- the copied URL shows the configured address;
- with the setting unset, both use the browser's address.

### Gates

- the server's typecheck and tests;
- the `packages/types` build;
- the frontend's typecheck, tests and build;
- the root lint.

## 6. Rollout

Branch `feat/overlay-public-url-origin`, one commit per step, each green:

1. The server and types: config, `publicUrlOf`, `GET /app`, `{ path, url }`.
2. The frontend: the app service, the masked URL, Copy URL.
3. Docs:
   - this spec's status and results;
   - the contract's `/url` answer and `GET /app`;
   - `apps/server/AGENTS.md`.

## Results

The browser check ran on the overlay harness: the server's overlay, style, users, metrics and app routes over a disposable database (migrated, then dropped), signed in as one user, with Vite dev proxied to it and headless Chrome (clipboard permission granted) at 1440 px.

- **With `api.publicUrl` set to `https://iengineer.example.test/`:**
  - `GET /api/v1/app` answered `{"publicUrl":"https://iengineer.example.test"}`. The trailing slash was dropped.
  - The sub-header's OBS URL read `https://iengineer.example.test/o/863c310f2b12e9db/driver-tag/••••••/`.
  - Copy URL copied `https://iengineer.example.test/o/863c310f2b12e9db/driver-tag/<key>/`.
- **With it unset:**
  - `GET /api/v1/app` answered `{"publicUrl":null}`.
  - The masked and the copied URL both used `http://127.0.0.1:5317`, the browser's address.
- No page errors. Screenshot: the sub-header with the public address.

Tests:

- Server: 2382, up from 2366, 16 new:
  - the `publicUrl` schema and `ApiConfig`;
  - `GET /app`;
  - `/url` and `/url/reset` with a public address.
- Frontend: 1070, up from 1061, 9 new:
  - the app service;
  - the masked URL with an origin;
  - Copy URL with the server's full URL, in the sub-header and on the card.

## Deviations

- **The URL calls changed in step 2, not step 1.** `getOverlayUrl` and `resetOverlayUrl` started returning `{ path, url }` in step 2. Step 1 stayed green because the frontend still read `path` from the new answer.
- **The `publicUrl` check guards its own parse.** It tests whether the value parses before reading its parts, because zod runs a refine even after the `url` check has failed.
