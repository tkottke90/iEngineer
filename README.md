<img src="Docs/brand/readme-header.png" alt="iEngineer" width="100%">

A telemetry and race-control foundation for iRacing. Two parts:

- **Tauri client** (racing PC, Windows): reads iRacing's shared memory and shows a compact live view. It publishes telemetry to Redis, switches the in-sim camera when the web app asks, and relays your own OBS.
- **Server** (any machine on your network, Docker): consumes the telemetry and runs fuel and lap analysis. It records sessions to PostgreSQL, serves the web app and serves stream overlays to OBS. It never connects to your OBS itself: the Tauri client does.

```
iRacing ──► Tauri client ──60 Hz live / 15 Hz session streams──► Redis ──► Server ──► Web app, OBS overlays
               ▲                                                   │          │
               └──────── camera and OBS commands and acks ◄────────┘          └──► PostgreSQL
    OBS ◄──obs-websocket──► Tauri client
```

The web app has four sections:

- **Race Control:** the live session for your car: standings, the cars around you, battles, fuel and the pit plan, the event feed, and camera control with a clear outcome for every request.
- **Stream Control:** run your broadcast (OBS scenes, iRacing cameras, shots and triggers), and build stream overlays, HTML pages made from Nunjucks templates and the live session data, edited in the browser with a live preview, with shared styles.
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
npm run sim:camera-client                              # acks camera commands like the Windows client (--obs: its OBS too)
npm run sim:obs                                        # stands in for OBS's WebSocket server
```

### Developing

```bash
npm run setup          # .env, npm install, redis + postgres containers
npm run dev:server     # the server on :3000, after applying pending migrations
npm run dev:frontend   # the web app on Vite, proxying /api, /ws and /o to the server
```

The server reads its config from `.config-local/` in development (`apps/server/AGENTS.md`, Config).

## Broadcast control

To connect your OBS, turn on its WebSocket server (**Tools → WebSocket Server Settings**), then in the Tauri client's **Settings → OBS** turn OBS control on and enter the address and password. The default address, `ws://127.0.0.1:4455`, is OBS on the same PC. obs-websocket has no TLS of its own, so `wss://` needs a TLS proxy in front of it. The password stays in the client's keychain, and only your account can see or switch your OBS.

**Stream Control → Overview** then has:

- **Shots:** an OBS scene and an iRacing camera taken together. Build one in **Next**, **Take** it, save it for later, and go **Back** to what was on air before.
- **Camera:** pick a car and camera group, or let iRacing choose with **Most exciting** or **Crashes**, and show or hide iRacing's own interface.
- **Triggers:** turn your rules on and off.

In **Stream Control → Broadcast** you write the trigger rules. Each runs a saved shot when your car enters or leaves pit road or its pit stall, is towed or repaired, or when a flag, rain or track wetness changes. A rule either switches or lines the shot up for you to take. The master switch is off until you turn it on. While you are in the car iRacing keeps the camera on your view, so a rule switches only the scene. You can also delay the scene change after the camera.

Designs: `Docs/Specs/obs-connection.md`, `obs-shots.md` and `broadcast-triggers.md`.

## Stream overlays

1. In **Stream Control → Overlays**, create an overlay or open the seeded `driver-tag`.
2. Edit `index.njk`, CSS, JS and assets in the browser. The preview shows unsaved edits against the live session or sample data, and the **Fields** tab lists every value you can use, with its current value.
3. **Copy URL**, and add an OBS **Browser** source with it and the overlay's width and height. Live overlays poll for new data and update in place; saving in the editor reloads them.

An overlay URL carries its own key, so OBS needs no sign-in; **Reset URL** replaces a leaked one. Overlays are cached in memory and keep serving while PostgreSQL is down. The URLs, data feed and page script API are in `Docs/Specs/contracts/overlays.md`.

## Tauri client

Set the server's address in **Settings**, then sign in. Signing in registers the client to your account and gives it its own Redis credentials, so there is no Redis setting. The **Live** tab shows the iRacing and Redis status, the publisher state and whether camera control is available. Camera control requires Windows and is off until you turn it on, and so is OBS control (see Broadcast control).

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

- `Docs/Specs/contracts/` describes the Redis streams, camera Pub/Sub, the dashboard feed, OBS control, shots, triggers, the APIs and overlays; `Docs/Specs/` holds the designs.
- `AGENTS.md` is the contributor and agent guide, with `apps/server/AGENTS.md` and `apps/frontend/AGENTS.md` for each app.
- Documents marked **Superseded** describe the earlier voice/LLM/stream-director product and are kept as history.
