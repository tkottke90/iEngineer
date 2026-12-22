<img src="Docs/brand/readme-header.png" alt="iEngineer" width="100%">

A telemetry and race-control foundation for iRacing. Two parts:

- **Tauri client** (racing PC, Windows): reads iRacing's shared memory and shows a compact live view. It publishes telemetry to Redis and switches the in-sim camera when Race Control asks.
- **Server** (any machine on your network, Docker): consumes the telemetry and runs fuel and lap analysis. It records sessions to PostgreSQL, serves the web app and serves stream overlays to OBS.

```
iRacing ──► Tauri client ──60 Hz live / 15 Hz session streams──► Redis ──► Server ──► Web app, OBS overlays
               ▲                                                   │          │
               └────────────── camera:command / camera:ack ◄───────┘          └──► PostgreSQL
```

The web app has four sections:

- **Race Control:** the live session for your car: standings, the cars around you, battles, fuel and the pit plan, the event feed, and camera control with a clear outcome for every request.
- **Stream Control:** stream overlays, HTML pages built from Nunjucks templates and the live session data, edited in the browser with a live preview, and shared styles.
- **Data Explorer:** charts and tables over your sessions' laps and samples, and metrics you build and use in overlays.
- **Schedule:** plan who drives and spots in an endurance race, and follow it live.

Everyone signs in (OIDC), and sees only the sessions their own client or linked iRacing account took part in.

## Quick start

Prerequisites: Docker, Node 20+, and an `NPM_TOKEN` for the private `@tkottke90` registry (image builds need it).

```bash
cp .env.example .env              # adjust credentials and ports if needed
NPM_TOKEN=… npm run stack:up      # redis + postgres + server on http://localhost:3000
curl localhost:3000/api/health
```

The server's settings, sign-in among them, are in `infra/config/config.yaml`. Without an OIDC provider (`auth.open_id_config`), sign-in is off. Releases ship a deploy kit with a prebuilt image (`Docs/Specs/release-deployment.md`).

No iRacing at hand? Drive the server with a simulated session and a stand-in camera client:

```bash
npm run sim -- --laps 12 --pit-lap 5 --refuel-to 50   # writes the real Tauri wire format
npm run sim:camera-client                              # acks camera commands like the Windows client
```

### Developing

```bash
npm run setup          # .env, npm install, redis + postgres containers
npm run dev:server     # the server on :3000, after applying pending migrations
npm run dev:frontend   # the web app on Vite, proxying /api, /ws and /o to the server
```

The server reads its config from `.config-local/` in development (`apps/server/AGENTS.md`, Config).

## Stream overlays

1. In **Stream Control → Overlays**, create an overlay or open the seeded `driver-tag`.
2. Edit `index.njk`, CSS, JS and assets in the browser. The preview shows unsaved edits against the live session or sample data, and the **Fields** tab lists every value you can use, with its current value.
3. **Copy URL**, and add an OBS **Browser** source with it and the overlay's width and height. Live overlays poll for new data and update in place; saving in the editor reloads them.

An overlay URL carries its own key, so OBS needs no sign-in; **Reset URL** replaces a leaked one. Overlays are cached in memory and keep serving while PostgreSQL is down. The URLs, data feed and page script API are in `Docs/Specs/contracts/overlays.md`.

## Tauri client

Set the server's address in **Settings**, then sign in. Signing in registers the client to your account and gives it its own Redis credentials, so there is no Redis setting. The **Live** tab shows the iRacing and Redis status, the publisher state and whether camera control is available. Camera control requires Windows and is off until you turn it on.

- Develop: `npm run dev:tauri`
- Windows exe from macOS: `./scripts/build-windows-push.sh` (MinGW cross-compile)
- Native Windows build: `scripts\build-windows.cmd`, or the _Build Windows client_ GitHub workflow

## Checks

```bash
npm run build && npm run typecheck && npm run lint
npm test                                                    # integration suites skip without DATABASE_TEST_URL
(cd apps/tauri-client/src-tauri && cargo test --lib -- --test-threads=1)
```

## Docs

- `Docs/Specs/contracts/` describes the Redis streams, camera Pub/Sub, the dashboard feed, the APIs and overlays; `Docs/Specs/` holds the designs.
- `AGENTS.md` is the contributor and agent guide, with `apps/server/AGENTS.md` and `apps/frontend/AGENTS.md` for each app.
- Documents marked **Superseded** describe the earlier voice/LLM/stream-director product and are kept as history.
