# Contract: Browser Dashboard Feed

**Status:** Current (reset, 2026-12).
**Producer:** hub (`apps/hub-server/src/pages/home.server.ts`, `src/dashboard/build-dto.ts`).
**Consumer:** the race-control page at `/` (`src/pages/home.tsx`).
**Type:** `DashboardDTO` in `packages/types/src/dashboard.ts`.

## Transport

The feed uses hono-preact realtime: a `route.liveLoader` subscribed to the `dashboard` signal channel, delivered to the browser over SSE (`POST /__loaders`, `Accept: text/event-stream`, module `src/pages/home`, loader `dashboard`).

- **Publishing.** The pipeline signals the channel after every change.
  - Live and session telemetry are coalesced to at most one push every **200 ms** (about 5 Hz).
  - Laps, pit stops, session and connection changes, and camera results push immediately.
  - A **1 s** heartbeat push keeps the freshness and staleness indicators moving when no data arrives.
- **Loading.** On every publish the loader rebuilds the full snapshot from in-memory state. It never queries PostgreSQL or Redis, so a database outage cannot stall the feed.
- **No polling or reloads.** The browser never polls and never reloads the page.

## Snapshot

`DashboardDTO` is a complete snapshot, not a diff; the client replaces its state on every push. Its top-level fields:

| Field | Contents |
| --- | --- |
| `connection` | Hub Redis readiness, iRacing connection (from `iracing:events:connection`), Tauri client presence, and persistence health (`healthy`, `queued`, `dropped`, `lastError`) |
| `session` | Session key, track, session type, car, driver, phase, laps or time remaining. `null` when there is no active session. |
| `telemetry` | Current hero values plus `liveAgeMs` / `sessionAgeMs` and `stale` (live data older than 2 s, or none) |
| `strategy` | The `StrategySnapshot` from the hub analysis: laps, lap stats, fuel analysis, pit recommendation with assumptions and missing inputs, service state and last stop |
| `camera` | `available` with a `reason`, the session's camera groups, the car list (pace car and spectators excluded, ordered by position), the current selection from live `Cam*` values, and the last command result |

### Freshness and degraded states

- Every age is measured on the hub as `now − receivedAt`. When telemetry is stale, the UI shows a "Stale" badge and the data age.
- When persistence is unhealthy, the status bar shows "DB degraded" with queued and dropped counts. Live analysis is unaffected.
- `camera.available` is false, with a human-readable `reason`, when any of these hold:
  - Redis is down;
  - no client is connected;
  - the client cannot switch cameras (non-Windows);
  - iRacing is not running on the racing PC;
  - there is no active session;
  - the session reports no camera groups.

## Camera action

The `switchCamera` server action (`POST /` with `{module: "src/pages/home", action: "switchCamera", payload: {carNumber, group, camera?}}`) resolves to a `CameraActionResult` with exactly one `outcome` from [camera.md](./camera.md#hub-outcomes). The UI shows the outcome and reason. It never assumes success: the current-camera line comes from live telemetry, not from the command.

## Static assets

Files in `apps/hub-server/public/` (`/assets/*`, `/favicon.svg`) are copied to `dist/client` by `vite build` and served by the hub with content types from their extension. A missing `/assets/*` path returns 404. The JS bundle is served by the Node adapter under `/static/*`. There is no upload or user-managed asset feature.
