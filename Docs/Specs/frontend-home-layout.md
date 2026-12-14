# Design: the frontend shell and Home page

**Status:** Implemented 2026-12-14 on `feat/frontend-shell`.
**Scope:** `apps/frontend` only. The hub's UI (`apps/hub-server`) is not reused; this is a fresh start.
**Theme:** `@tkottke90/theme-hexagon-tactical` 1.0.0. Its `AGENTS.md` (shipped in the package) is the style guide and is not repeated here.
**Data:** `DashboardDTO` from `packages/types/src/dashboard.ts`, unchanged. Contract: `Docs/Specs/contracts/browser-feed.md`.

## Intent

Build the application shell (header, optional sub-header, scrolling content, phone tab bar) and the Home page, and set the theme up correctly. Get this right before any other page is built on top of it.

Home is a starting place: it shows whether live data is arriving and links to the four sections, and nothing more.

## Non-goals

- Connecting to the server's dashboard feed. Home runs on typed sample data; the feed is the next spec.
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

`app.tsx` nests `LocationProvider` > `DashboardProvider` > `Router`: the provider reads the sample from the query string, and the dashboard state survives route changes.

### Structure

A column of fixed rows filling `h-dvh` (not `h-screen`, which a phone's browser toolbar overlaps):

1. Header.
2. Sub-header (optional).
3. Content: takes the remaining height and is the only part that scrolls.
4. Tab bar (phones and tablets), padded by `env(safe-area-inset-bottom)`.

### Breakpoints

| Width | Nav | Status |
| --- | --- | --- |
| < `lg` (1024px), phones and tablets | bottom tab bar: icon and short label | one summary tag |
| `lg` to < `xl` | nav keys in the header: icon and short label | one summary tag |
| `xl` (1280px) to < `wide` | nav keys in the header: full label | one summary tag |
| ≥ `wide` (1440px, defined in `index.css`) | nav keys in the header: full label | all five tags |

Measured with the five nav keys: full labels leave no room at 1024px, and full labels with the five tags overflow 1280px by 41px. Each step above leaves about 100px spare.

### Header

Left to right:

- **Brand:** "iEngineer", uppercase, linking to `/`.
- **Nav** (≥ `lg`): one `.ht-navkey` per nav item (Home, then the sections). The current section comes from `useLocation()` and is marked `aria-current="page"`.
- **Status:** five `.ht-tag`s (≥ `wide`), or one summary tag. The summary tag is a button that opens a native `popover` listing all five.
- **Preferences:** a `theme-toolbar-button` with a lucide settings icon and `label="Preferences"`, routing to `/preferences`.

The header is a full-width bar: a `--color-surface-raised` to `--color-surface` gradient with a 3px `--color-border` bottom edge. It does not cut its corners, because it meets the screen edges.

### Tab bar

Below `lg`, one tab per nav item (Home, then the sections): icon and short label. The current tab is lime (ink and a top bar with a small glow); the others are `--color-text-muted`. It sits on `--color-surface` with a 3px `--color-border` top edge.

### Sections

`src/sections.ts` lists the four sections once, for the Home launcher. It also exports `navItems`, Home (`/`, lucide `House`) followed by the sections, which the header nav and the tab bar read so the current page is always marked. Home is current only on `/`.

| Path | Label | Short label | Description |
| --- | --- | --- | --- |
| `/race-control` | Race Control | Race | Strategy, stints and the camera. |
| `/stream-control` | Stream Control | Stream | What the broadcast shows. |
| `/data-explorer` | Data Explorer | Data | Laps and series for the session. |
| `/schedule` | Schedule | Schedule | Upcoming sessions and events. |

Each entry also names a lucide icon. Preferences (`/preferences`) is not a section: it is reached only from the header's settings key.

Until they are built, the five paths render `NotFound` inside `AppLayout`, so the nav works and the shell can be checked on every route.

### Status tags

`src/dashboard/status.ts` turns a `DashboardDTO` into the five tags. It is pure.

| Tag | On (lime) | Alert (red) | Off (grey) |
| --- | --- | --- | --- |
| Live | `telemetry.liveAgeMs` not null and not `telemetry.stale` | `telemetry.stale` | `telemetry.liveAgeMs` null |
| Redis | `connection.redis` | `connection.redis` false | never |
| iRacing | `connection.iracing` true | never | `false` or `null` |
| Client | `connection.clients` not empty | never | empty |
| Rec | `connection.persistence.healthy` | `healthy` false | `persistence` null |

Rec means persistence is writing the session.

The summary tag reads "N/5 OK", where N counts the tags that are on. Its state is alert if any tag is alerting, else on if every tag is on, else off. Every tag pairs its colour with a word.

## 3. Home

Arrangement: stacked. The same order on every screen.

### Sub-header: session identity

Track, session type and car, each with a small uppercase label stacked above its value (at every width), then a Live / Stale / Idle tag derived from the same rule as the Live status tag (off reads "Idle"). Below `md` it shortens to track and session type. With no session it reads "No session".

### Player car plate

A `.ht-plate` titled "Player car" (plate-title style: uppercase, muted, led by a skewed lime tab).

- The driver's name (`session.driverName`), as content (sentence case).
- Three `theme-counter` readouts: position (`P3`, from `telemetry.position`), lap (`telemetry.lap`), and fuel in litres with its percentage (`telemetry.fuelLevel`, `telemetry.fuelPct`).
- A value that is `null` renders "—", never 0.

| State | When | Plate |
| --- | --- | --- |
| Live | session present, Live tag on | lime edge, readouts lit |
| Stale | session present, `telemetry.stale` | red edge, readouts dimmed, a "Stale · 14s" alert tag (age from `liveAgeMs`) in the title row |
| No session | `session` null | grey edge, "No session. Waiting for a racing client to publish telemetry." |

### Launcher

One `.ht-plate` link per section from `sections.ts`: icon, label, description. The grid is 1 across below `md`, 2 across from `md`, and 4 across from `xl`. A launcher plate's edge turns lime on hover and keyboard focus, and focus also shows the theme's 2px lime outline.

## 4. Sample data

`src/dashboard/samples.ts` holds three typed `DashboardDTO` fixtures: `live`, `stale` and `none` (no session, no client, `liveAgeMs` null).

`src/dashboard/context.tsx` provides `DashboardProvider` and `useDashboard()`. For now the provider returns the fixture named by `?sample=live|stale|none` in the URL, and `live` for a missing or unknown value. Components read only `useDashboard()`, so wiring the live feed later changes this file alone.

## 5. Files

```
src/main.tsx
src/app.tsx
src/index.css
src/theme-hexagon-tactical.d.ts
src/sections.ts
src/dashboard/status.ts
src/dashboard/samples.ts
src/dashboard/context.tsx
src/components/layout/app-layout.tsx
src/components/layout/header.tsx
src/components/layout/tab-bar.tsx
src/components/layout/status-tags.tsx
src/routes/home/home.tsx
src/routes/home/player-car.tsx
src/routes/home/launcher.tsx
src/routes/home/session-strip.tsx
src/routes/not-found.tsx
```

`src/components/layout.tsx` (the dashed wireframe) and `src/routes/home.tsx` are replaced by the files above.

## 6. Testing

Vitest with jsdom, already configured.

- `theme-elements.test.tsx`: the Preact 11 check in section 1. Runs first.
- `status.test.ts`: every cell of the status table, and the summary's count and state.
- `player-car.test.tsx`: `null` renders "—"; the stale state shows the alert tag with its age; no session shows the waiting message.
- `launcher.test.tsx`: every section is linked, with its icon rendered.

Check by eye with `npm run dev` at 375px, 800px and 1440px wide, with each of `?sample=live`, `stale` and `none`:

- only the content area scrolls; header, sub-header and tab bar stay put;
- the tab bar clears the phone's safe area;
- tabbing through brand, nav, status summary, settings key and launcher shows the lime focus ring on each;
- no colour on the page comes from outside the theme's tokens.

Gates: the frontend's `typecheck`, `test` and `build`, and the root `lint`.
