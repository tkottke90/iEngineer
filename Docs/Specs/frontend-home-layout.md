# Design: the frontend shell and Home page

**Status:** Implemented 2026-12-14 on `feat/frontend-shell`.
**Scope:** `apps/frontend` only. The hub's UI (`apps/hub-server`) is not reused; this is a fresh start.
**Theme:** `@tkottke90/theme-hexagon-tactical` 1.0.0. Its `AGENTS.md` (shipped in the package) is the style guide and is not repeated here.
**Data:** `DashboardDTO` from `packages/types/src/dashboard.ts`, unchanged. Contract: `Docs/Specs/contracts/browser-feed.md`.

## Intent

Build the application shell (header, optional sub-header, scrolling content, phone tab bar) and the Home page, and set the theme up correctly. Get this right before any other page is built on top of it.

Home is a starting place: it shows whether live data is arriving and links to the four sections, and nothing more.

## Non-goals

- The WebSocket dashboard feed. Home polled `GET /api/v1/dashboard`; `Docs/Specs/race-control-driver-view.md` moved it onto the socket, with the poll as the fallback (section 4).
- The server's page gate. Signed-out users are sent to sign in by the dev gate and by the API client (section 4); gating pages on the server belongs with serving the built frontend from it.
- Content for Race Control, Stream Control, Data Explorer, Schedule or Preferences. Their routes render the not-found page inside the shell.
- Light mode. The theme is dark only.

## 1. Theme setup

### Loading

`src/main.tsx` imports, in this order:

1. `@tkottke90/theme-hexagon-tactical`, which registers every `theme-*` element.
2. `@tkottke90/theme-hexagon-tactical/tokens.css`, the design tokens on `:root`.
3. `@/index.css`.

`index.html` loads Chakra Petch (weights 400–700) from Google Fonts, titles the page "iEngineer", and sets `viewport-fit=cover`.

### Tailwind maps the tokens; it defines no colours

`src/index.css` is rewritten from scratch:

```css
@import 'tailwindcss';

@theme {
  --color-*: initial; /* drop Tailwind's palette: only theme colours exist */
}

@theme inline reference {
  --color-bg: var(--color-bg);
  --color-brand-500: var(--color-brand-500);
  /* …one line per token in tokens.css… */
}
```

- `--color-*: initial` removes Tailwind's default palette, so a colour outside the theme (`bg-red-500`) is not a class that exists.
- `inline reference` makes each utility read the token directly (`bg-brand-500` → `background-color: var(--color-brand-500)`) without Tailwind re-declaring the variable. Verified against Tailwind 4.3: no `:root` declarations are emitted, so nothing collides with `tokens.css`.
- Map every token group in `tokens.css`: surfaces, edges, brand, chip, neutral, status, ink and skeleton colours, plus `--font-sans`, `--font-mono`, `--radius-theme` and `--radius-theme-sm`.
- Never paste a token's hex value into `index.css` or a component.

Utilities are named after the token, so `--color-text-muted` is `text-text-muted` and `--color-border` is `border-border`.

### Base and component layers

- `@layer base`: `html, body, #app` fill the viewport and do not scroll. `body` uses the theme's page-background recipe (carbon weave plus sheen), `--color-text` and `--font-sans`.
- `@layer components` holds the theme's recipes for parts the package does not ship as elements:
  - `.ht-plate`: the cut-corner plate recipe. Its edge colour is a custom property (`--edge`), so a plate is marked lime (active) or red (alert) by changing the colour, never the border width. It sets no `display`: that would show a closed `popover` plate.
  - `.ht-plate-title`: a plate's title, led by a skewed lime tab.
  - `.ht-tag`: the skewed status tag, with `data-state="on" | "off" | "alert"`.
  - `.ht-navkey`: a nav link styled as a theme key (three-stop gradient, `--color-void` border, ledge, press). `aria-current="page"` makes it a lime key; others are graphite with `--color-text` ink (the theme measures muted ink on graphite at 3.1:1).

Everything else (layout, spacing, breakpoints) is Tailwind utilities. Anything the package ships (`theme-counter`, `theme-toolbar-button`, `theme-text`, …) is used as the element, not rebuilt.

### JSX types

`src/theme-hexagon-tactical.d.ts` declares the `theme-*` tags the app uses on `preact`'s `JSX.IntrinsicElements`, using the `ThemeProps<T>` pattern from the package's `AGENTS.md`. A wrong attribute value is then a type error.

### Preact 11

The package documents Preact 10. Before any UI work, a test renders real `theme-*` elements with Preact 11 and checks that:

- non-string props (`pressed`, `value`) arrive as properties, typed;
- `onClick` fires on `theme-toolbar-button`.

If either fails, set the affected props through a `ref` and record the workaround next to the type declarations. As in Preact 10, `theme-slots`' `on` must always go through a `ref`.

### Package cleanup

The frontend was scaffolded from another project.

- Rename the package from `beamng-track-ui` to `@iracing-engineer/frontend`.
- Add `lit` (the theme's peer dependency) and `@iracing-engineer/types`.
- Remove `@radix-ui/react-slot`, `class-variance-authority`, `tw-animate-css`, `three` and `@types/three`.
- Delete `components.json`, `src/components/ui/button.tsx` and `src/components/scene.tsx`.
- Replace `lucide-react` with `lucide-preact`: `lucide-react` 1.x renders nothing through `preact/compat`.
- Keep `clsx` and `tailwind-merge` (`cn`) and `preact-iso` (routing).

The repository root holds Preact 10 for the hub, and hoisted packages (`lucide-preact`) would bind to it and render nothing. `vite.config.ts` sets `resolve.dedupe: ['preact']`, and inlines `lucide-preact` in Vitest so the dedupe applies there too. `launcher.test.tsx` fails if icons stop rendering.

## 2. The shell

### Use

```tsx
<AppLayout subHeader={<SessionStrip />}>{content}</AppLayout>
```

Every page renders `AppLayout`. The sub-header is shown only when `subHeader` is passed.

`app.tsx` nests `LocationProvider` > `Router`. Components read the dashboard from `useDashboard()` in `services/race-control.service.ts`; its state lives in the service, so it survives route changes.

### Structure

A column of fixed rows filling `h-dvh` (not `h-screen`, which a phone's browser toolbar overlaps):

1. Header.
2. Sub-header (optional).
3. Content: takes the remaining height and is the only part that scrolls.
4. Tab bar (phones and tablets), padded by `env(safe-area-inset-bottom)`.

### Breakpoints

| Width                                     | Nav                                          | Status          |
| ----------------------------------------- | -------------------------------------------- | --------------- |
| < `lg` (1024px), phones and tablets       | bottom tab bar: icon and short label         | one summary tag |
| `lg` to < `xl`                            | nav keys in the header: icon and short label | one summary tag |
| `xl` (1280px) to < `wide`                 | nav keys in the header: icon and full label  | one summary tag |
| ≥ `wide` (1600px, defined in `index.css`) | nav keys in the header: icon and full label  | all five tags   |

Measured with the five nav keys and the user menu ("T. Kottke"): full labels leave no room at 1024px, and full labels with the five tags overflow 1440px by 77px. Beyond the header's 24px gap, about 21px is spare at 1024px, 49px at 1280px and 63px at 1600px. The 1024px step is the tightest: a wider fallback font or a long name (the name truncates at 10rem) could overflow it.

### Header

Left to right:

- **Brand:** "iEngineer", uppercase, linking to `/`.
- **Nav** (≥ `lg`): one `.ht-navkey` per nav item (Home, then the sections). The current section comes from `useLocation()` and is marked `aria-current="page"`.
- **Status:** five `.ht-tag`s (≥ `wide`), or one summary tag. The summary tag is a button that opens a native `popover` listing all five.
- **User menu:** the signed-in user's avatar (`.ht-avatar`, the theme's tile recipe at 32px, since `theme-chip` fixes its size at 50px) with their short name ("T. Kottke", from `md`) and a chevron. It is a button that opens a native `popover`: the full name, email and iRacing ID (`iracingId` from `/auth/me`, `-` when not configured), then Preferences (`/preferences`) and Log out (`/api/v1/auth/logout`). The avatar shows the name's first letter on a grey, blue or rust tile, picked from a hash of `sub` so a user keeps one colour. Until the user is known it is a blank grey tile.

The header is a full-width bar: a `--color-surface-raised` to `--color-surface` gradient with a 3px `--color-border` bottom edge. It does not cut its corners, because it meets the screen edges.

### Tab bar

Below `lg`, one tab per nav item (Home, then the sections): icon and short label. The current tab is lime (ink and a top bar with a small glow); the others are `--color-text-muted`. It sits on `--color-surface` with a 3px `--color-border` top edge.

### Sections

`src/sections.ts` lists the four sections once, for the Home launcher. It also exports `navItems`, Home (`/`, lucide `House`) followed by the sections, which the header nav and the tab bar read so the current page is always marked. Home is current only on `/`.

| Path              | Label          | Short label | Description                      |
| ----------------- | -------------- | ----------- | -------------------------------- |
| `/race-control`   | Race Control   | Race        | Strategy, stints and the camera. |
| `/stream-control` | Stream Control | Stream      | What the broadcast shows.        |
| `/data-explorer`  | Data Explorer  | Data        | Laps and series for the session. |
| `/schedule`       | Schedule       | Schedule    | Upcoming sessions and events.    |

Each entry also names a lucide icon. Preferences (`/preferences`) is not a section: it is reached only from the user menu.

Until they are built, the five paths render `NotFound` inside `AppLayout`, so the nav works and the shell can be checked on every route.

### Status tags

`src/dashboard/status.ts` turns a `DashboardDTO` into the five tags. It is pure.

| Tag     | On (lime)                                                | Alert (red)              | Off (grey)                 |
| ------- | -------------------------------------------------------- | ------------------------ | -------------------------- |
| Live    | `telemetry.liveAgeMs` not null and not `telemetry.stale` | `telemetry.stale`        | `telemetry.liveAgeMs` null |
| Redis   | `connection.redis`                                       | `connection.redis` false | never                      |
| iRacing | `connection.iracing` true                                | never                    | `false` or `null`          |
| Client  | `connection.clients` not empty                           | never                    | empty                      |
| Rec     | `connection.persistence.healthy`                         | `healthy` false          | `persistence` null         |

Rec means persistence is writing the session.

The summary tag reads "N/5 OK", where N counts the tags that are on. Its state is alert if any tag is alerting, else on if every tag is on, else off. Every tag pairs its colour with a word.

## 3. Home

Arrangement: stacked. The same order on every screen.

### Sub-header: session identity

Track, session type and car, each with a small uppercase label stacked above its value (at every width), then a Live / Stale / Idle tag derived from the same rule as the Live status tag (off reads "Idle"). Below `md` it shortens to track and session type. With no session it reads "No session". Without a fresh snapshot the tag says why instead: Connecting, Offline or Signed out (`connectionState`), and with no snapshot at all it reads "No data yet".

### Player car plate

A `.ht-plate` titled "Player car" (plate-title style: uppercase, muted, led by a skewed lime tab).

- The driver's name (`session.driverName`), as content (sentence case).
- Three `theme-counter` readouts: position (`P3`, from `telemetry.position`), lap (`telemetry.lap`), and fuel in litres with its percentage (`telemetry.fuelLevel`, `telemetry.fuelPct`).
- A value that is `null` renders "—", never 0.

| State                      | When                               | Plate                                                                                        |
| -------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------- |
| Live                       | session present, Live tag on       | lime edge, readouts lit                                                                      |
| Stale                      | session present, `telemetry.stale` | red edge, readouts dimmed, a "Stale · 14s" alert tag (age from `liveAgeMs`) in the title row |
| No session                 | `session` null                     | grey edge, "No session. Waiting for a racing client to publish telemetry."                   |
| Connecting                 | no answer yet                      | grey edge, "Connecting to the server…"                                                       |
| Unreachable                | a poll failed, last snapshot known | the last values, red edge, readouts dimmed, a "Server unreachable" alert tag                 |
| Unreachable, nothing known | a poll failed, no snapshot yet     | red edge, "Can't reach the server. Retrying…"                                                |
| Sign-in failed             | 401 after `?login=failed`          | red edge, "Sign-in failed." with a "Try again" link to sign in                               |

The header shows the five status tags only while the snapshot is fresh; otherwise one tag says Connecting, Offline or Signed out, because the server's last word is not what is true now.

### Launcher

One `.ht-plate` link per section from `sections.ts`: icon, label, description. The grid is 1 across below `md`, 2 across from `md`, and 4 across from `xl`. A launcher plate's edge turns lime on hover and keyboard focus, and focus also shows the theme's 2px lime outline.

## 4. Data

### Services and models

- `src/services/` holds data access: fetch functions for the API, any state they keep, and the hooks components use.
- `src/models/` holds state as classes with helpers to read and change it.

| File                               | Role                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `services/api.ts`                  | `apiFetch(path)`: JSON with the session cookie. 401 sends the browser to `/api/v1/auth/login` and throws `UnauthorizedError`; other failures throw `ApiError` with the status. |
| `services/race-control.service.ts` | `fetchDashboard()` (`GET /api/v1/dashboard`), `fetchRaceState()`, `createLiveFeed`, `useDashboard()` and `useRaceState()`                                                      |
| `services/user.service.ts`         | `fetchCurrentUser()` (`GET /api/v1/auth/me`), fetched once per page load and shared (a failure is retried on next use), `useCurrentUser()`, and `LOGOUT_URL`                   |
| `models/user.model.ts`             | `User`, validated from the `/auth/me` body: `iracingId` (null when not configured), `shortName`, `initial`, `tile`                                                             |

`app.tsx` scopes preact-iso's link handling to paths outside `/api` (`CLIENT_ROUTES`): links to sign in and log out are server pages, and preact-iso would otherwise route them in the browser to the not-found page.
| `models/live-state.model.ts` | `LiveState<T>`: the last good value (`data`), `loading` / `ready` / `error`, the error, when it arrived; `update`, `fail`, `reset`, `subscribe`. Each change replaces the snapshot object. |
| `services/socket.ts` | `SocketClient`: the page's one connection to `/ws` (see `Docs/Specs/race-control-driver-view.md`, section 2) |

A feed (`createLiveFeed`) runs while at least one component uses its hook. It listens to its server channel over the socket; while the socket is not open it polls the REST read instead: at once, then 1s after each answer (one request at a time), aborting the request in flight when the last user releases it, polling on through failures, and stopping on `UnauthorizedError`. A failure keeps the last snapshot and marks it `error`, as does 3s of silence on an open socket.

`src/dashboard/samples.ts` keeps three `DashboardDTO` fixtures (`live`, `stale`, `none`) for tests.

### Signed out

The dashboard routes need a signed-in user. Two places send a signed-out browser to sign in:

- **`apiFetch`**, on any 401: covers a session that expires while a page is open.
- **The dev gate** (`vite/auth-gate.ts`, dev server only), on page loads. It stands in for a server page gate, which never sees pages Vite serves. For a page request (GET or HEAD, `Accept: text/html`, not `/api`, `/src`, `/node_modules`, `/@…` or a file with an extension) it asks `${API_URL}/api/v1/auth/me` with the browser's cookies:
  - 401: redirect to `/api/v1/auth/login`;
  - 2xx: serve the page, passing on any `Set-Cookie` (the server refreshes an expired access token while answering, and with rotating refresh tokens a dropped cookie would sign the user out);
  - anything else, or no answer (server down, auth not configured): serve the page, warn once in the Vite log, and let the API calls handle it.

Neither redirects when the URL has `?login=failed` (the server's callback after a failed sign-in), so a broken sign-in cannot loop; Home offers "Try again" instead.

For the callback to land back on the Vite dev server, set the OIDC callback URL to the Vite origin (`http://localhost:5173/api/v1/auth/code`); the proxy forwards it to the server, and the session cookies are set on the Vite origin.

## 5. Files

```
src/main.tsx
src/app.tsx
src/index.css
src/theme-hexagon-tactical.d.ts
src/sections.ts
src/dashboard/status.ts
src/dashboard/samples.ts
src/models/live-state.model.ts
src/services/api.ts
src/services/race-control.service.ts
src/services/user.service.ts
src/models/user.model.ts
src/components/layout/app-layout.tsx
src/components/layout/header.tsx
src/components/layout/tab-bar.tsx
src/components/layout/status-tags.tsx
src/components/layout/user-menu.tsx
src/routes/home/home.tsx
src/routes/home/player-car.tsx
src/routes/home/launcher.tsx
src/routes/home/session-strip.tsx
src/routes/not-found.tsx
vite/auth-gate.ts
```

`src/components/layout.tsx` (the dashed wireframe) and `src/routes/home.tsx` are replaced by the files above.

## 6. Testing

Vitest with jsdom, already configured.

- `theme-elements.test.tsx`: the Preact 11 check in section 1. Runs first.
- `status.test.ts`: every cell of the status table, and the summary's count and state.
- `player-car.test.tsx`: `null` renders "—"; the stale state shows the alert tag with its age; no session shows the waiting message.
- `launcher.test.tsx`: every section is linked, with its icon rendered.
- `user.model.test.ts`, `user.service.test.ts`, `user-menu.test.tsx`: the short name, initial and stable tile; the body is validated; the user is fetched once and retried after a failure; the menu's avatar, name and two links.
- `app.test.ts`: `/api` links are left to the browser.
- `live-state.model.test.ts`: the state's transitions, and that each change replaces the snapshot.
- `api.test.ts`: the body is returned; 401 redirects, except after `?login=failed`; other failures carry their status.
- `race-control.service.test.ts`: a feed starts on first use, shares one poll, stops and aborts on last release, recovers after a failure, stops polling on 401, polls only while the socket is not open, and marks a silent socket an error.
- `player-car.test.tsx` also covers connecting, unreachable with and without a snapshot, and failed sign-in.
- `vite/auth-gate.test.ts`: which requests are page loads, and the session check's answers (signed in with refreshed cookies, signed out, cannot say).

Check by eye with `npm run dev` against a running server, at 375px, 800px and 1440px wide:

- only the content area scrolls; header, sub-header and tab bar stay put;
- the tab bar clears the phone's safe area;
- tabbing through brand, nav, status summary, user menu and launcher shows the lime focus ring on each;
- no colour on the page comes from outside the theme's tokens.

Gates: the frontend's `typecheck`, `test` and `build`, and the root `lint`.
