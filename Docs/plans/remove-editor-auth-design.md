# Remove editor auth (HUB_SECRET gate)

Status: approved 2026-12-06. **Superseded** for `apps/server` by `Docs/Specs/overlay-ownership.md`: the editor API there needs a signed-in user, and each overlay and style belongs to its owner and viewers.

## Intent

The overlay editor and metrics editor are gated by a shared secret (`HUB_SECRET`, cookie `ie_auth`). Editing stays disabled unless the env var is set, which makes QA awkward. Remove the gate. Access control returns later with users and RBAC, before the hub is made available to a team.

## Goals

- Editor pages, upload endpoint and metric definition API work with no login and no env var.
- No auth code, login page, or `HUB_SECRET` references remain.
- Docs state that the editor is unauthenticated and LAN-only until RBAC.

## Non-goals / anti-goals

- No replacement auth, config flag, or compatibility shim.
- No change to read-only `/o/*` overlay serving or any telemetry path.
- Not a failure if RBAC later needs to reintroduce route middleware; it is designed then.

## Constraints

- The hub is reachable on the LAN only (confirmed by the owner). Writers can run Nunjucks template code on the hub, so it must not be exposed beyond a trusted network until RBAC lands.
- `AGENTS.md` is authoritative and describes `auth/guard.ts`; update it in the same change.

## Approaches

1. Delete the gate outright (**chosen**): matches "delete removed features outright"; RBAC will not reuse a cookie check.
2. Open by default when `HUB_SECRET` is unset: keeps dead auth code until RBAC.
3. Loopback/LAN enforcement in the hub: redundant with the network.

## Design

- Delete `src/auth/guard.ts`, `editor-request.ts`, `secret.ts`, and `next-path.ts` if unused elsewhere; delete the login page (`pages/login.tsx`, `login.server.ts`) and `tests/unit/auth/secret.test.ts`.
- `src/routes.ts`: drop `use: requireEditor` on the overlay and metrics subtrees and the `/login` route.
- `src/api.ts`: remove the two editor-cookie checks (upload endpoint, metric definitions API).
- Editor UI: remove sign-in, logout and "editing disabled" states.
- Remove `HUB_SECRET` from `.env.example`, compose files, README and setup scripts.
- Docs: `Docs/Specs/overlays.md` §10, `Docs/Specs/contracts/overlays.md`, `Docs/Specs/contracts/metrics-api.md`, `AGENTS.md` (the `auth/guard.ts` bullet), `ROADMAP.md` if it mentions it. Add a note: unauthenticated, LAN-only, deferred to RBAC.
- Tests: update integration/editor tests that sign in first.

## Left to the builder

Exact grep sweep for leftover references; whether `next-path.ts` has other users; test fixture adjustments.

## Verification

`npm run build && npm run typecheck && npm run lint`, hub unit tests, and integration tests if Redis/Postgres are available.
