# iEngineer

A telemetry and race-control foundation for iRacing. Two parts:

- **Tauri client** (racing PC, Windows): reads iRacing's shared memory and shows a compact live view. It publishes telemetry to Redis and switches the in-sim camera when the dashboard asks.
- **Hub** (any machine on your network, Docker): consumes the telemetry and runs fuel and lap analysis. It records sessions to PostgreSQL and serves a live race-control dashboard in the browser, with camera controls.

```
iRacing ──► Tauri client ──60 Hz live / 15 Hz session streams──► Redis ──► Hub ──► Browser dashboard
               ▲                                                   │         │
               └────────────── camera:command / camera:ack ◄───────┘         └──► PostgreSQL
```

What the dashboard shows:
- **Connection and freshness:** the status of Redis, iRacing, the racing client and recording, and how old each piece of data is.
- **Session:** track, car and driver, with laps or time remaining.
- **Fuel:** fuel per lap, laps of fuel and laps to the finish, each with a confidence level. Pit-lane, refuel, caution and outlier laps are excluded.
- **Pit call:** an advisory recommendation that lists the inputs and assumptions it used.
- **Laps:** times and pace trend.
- **Camera control:** with a clear outcome for every request (switched, rejected, not connected, timed out…).

The hub also serves **stream overlays**: HTML pages built from Nunjucks templates and the live session data, for OBS browser sources.

## Quick start (hub)

Prerequisites: Docker, Node 20+, and an `NPM_TOKEN` for the private `@tkottke90` registry (CI and image builds need it).

```bash
cp .env.example .env          # adjust credentials/ports if needed
NPM_TOKEN=… npm run stack:up  # redis + postgres + hub on http://localhost:3000
curl localhost:3000/healthz   # {"status":"ok","redis":"up","postgres":"up",…}
```

No iRacing at hand? Drive the dashboard with a simulated session and a stand-in camera client:

```bash
npm install
npm run sim -- --laps 12 --pit-lap 5 --refuel-to 50   # writes the real Tauri wire format
npm run sim:camera-client                              # acks camera commands like the Windows client
```

### Developing the hub

```bash
npm run setup:hub   # .env, npm install, redis + postgres containers
npm run dev:hub     # Vite dev server (http://localhost:5173) with the telemetry pipeline
```

## Stream overlays

1. Set `HUB_SECRET` in `.env` to anything other than `change-me` and restart the hub; the editor stays disabled until you do.
2. Open `http://<hub>/overlays` and sign in with the secret. A `driver-tag` overlay is seeded on first start.
3. Edit `index.njk`, CSS, JS and assets in the browser. The preview shows unsaved edits against the live session or sample data, and the **Fields** tab lists every value you can use, with its current value.
4. In OBS add a **Browser** source with the URL `http://<hub>/o/<slug>/` and the overlay's width and height. Live overlays poll for new data and update in place; saving in the editor reloads them.

Overlay URLs need no secret, so anyone on the network can load them. Overlays are cached in memory and keep serving while PostgreSQL is down. The URLs, data feed and page script API are in `Docs/Specs/contracts/overlays.md`.

## Tauri client

Set the Redis URL in **Settings → Connection**; it must reach the hub machine's Redis, which listens on port 6379 on all interfaces. The **Live** tab shows the iRacing and Redis status, the publisher state and whether camera control is available. Camera control requires Windows.

- Develop: `npm run dev:tauri`
- Windows exe from macOS: `./scripts/build-windows-push.sh` (MinGW cross-compile)
- Native Windows build: `scripts\build-windows.cmd`, or the *Build Windows client* GitHub workflow

## Configuration

Hub settings live in `.env` (see `.env.example`): Redis/PostgreSQL connection, `PORT`, `HUB_SECRET` (overlay editor), `OVERLAY_CSP_EXTRA`, and the telemetry tunables `PERSIST_SAMPLE_HZ`, `CAR_SAMPLE_INTERVAL_S`, `TELEMETRY_RETENTION_DAYS`, `PERSIST_QUEUE_MAX` and `FUEL_SAFETY_MARGIN_LAPS`. The defaults are provisional until measured against real sessions (`Docs/plans/reset-baseline.md`).

## Checks

```bash
npm run build && npm run typecheck && npm run lint
npm test -w packages/types -w packages/ui -w apps/tauri-client -w apps/hub-server
REDIS_URL=redis://localhost:6379 DATABASE_URL=postgresql://…/disposable_db npm run test:integration -w apps/hub-server
(cd apps/tauri-client/src-tauri && cargo test --lib -- --test-threads=1)
```

## Docs

- `Docs/Specs/contracts/` describes the Redis streams, camera Pub/Sub, dashboard feed and overlay contracts; `Docs/Specs/overlays.md` is the overlay design.
- `Docs/plans/` holds the reset plan, the implementation plan and the baseline.
- `AGENTS.md` is the contributor and agent guide.
- Documents marked **Superseded** describe the earlier voice/LLM/stream-director product and are kept as history.
