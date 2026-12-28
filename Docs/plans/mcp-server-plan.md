# Plan: MCP server for user agents

Design: `Docs/Specs/mcp-server.md` (approved 2026-12-27). Read it first; this plan does not repeat its rules.

**Before starting:** the template sandbox and the overlay page sandbox (the design's two prerequisites) are merged.

Five stages, each its own pull request, each passing the gates in `AGENTS.md`. Nothing is reachable by an agent until stage 2, and tokens stay useless until then.

## Stage 1: tokens

Built.

1. **Migration.** An `mcp_tokens` table (user, name, hash, scopes, created, expires, last used), deleted with its user, and `users.last_web_use`. Edit `src/prisma/contract.prisma`, `npm run contract:emit`, `npx prisma migration plan`. Additive.
2. **Token service** (`src/entities/mcp/tokens.ts`, `src/dao/mcp-tokens.dao.ts`): make, list, revoke, verify. Store the SHA-256 only. Verify refuses expired, revoked and users with no web use for 30 days.
   - Tests: the value is never stored or logged; each refusal; the 10-token limit.
3. **Last web use.** The cookie strategy's per-request user hook (`setupAuth`, beside `noteUser`) writes it, at most hourly.
4. **Routes** `/api/v1/agent-tokens` (cookie sign-in only): `GET`, `POST` (answers the value once), `DELETE /:id`. A user sees and revokes only their own.
5. **Page** `/preferences/agents`: the list, the create form with scopes and expiry, the once-only value, setup steps for Claude Code and a connector, the Team and Enterprise warning, and the warning for `live:read` with `overlays:write`.
   - Tests: component tests; an e2e spec that makes and revokes a token.

## Stage 2: endpoint, reference and read tools

Built. The Agents page already offers the write and live permissions; their tools arrived in stage 3 (write) and arrive in stage 4 (live).

1. **Check the SDK first.** Read the current `@modelcontextprotocol/sdk` (1.32 at planning) documentation for stateless Streamable HTTP and `Origin` checks, then pin it.
2. **Endpoint** (`src/mcp/`, mounted in `createApp()` after overlays): `POST /mcp`, bearer only, off without auth. Add `mcp` to `CLIENT_ROUTES` in both `src/spa.ts` and `apps/frontend/src/app.tsx`, and to the Vite proxy.
3. **Limits and logging:** 120 calls a minute a token; one log line a call (token id, tool, outcome).
4. **Scope registry:** each tool declares its scope. `tools/list` filters by it and `tools/call` checks it again, in one place.
5. **Reference:** `get_reference` and resources from `packages/types` (`explore-fields.ts`, `overlay-fields.ts`). Write the **authoring** topic; a test checks every filter and chart function it names exists.
6. **Read tools:** `list_items`, `get_item`, `read_file`, `preview`. Call the functions in `entities/overlays/editor-api.ts` and `accessOf`, with the caller from `store.callerOf`. Move any check that lives only in `handlers/overlay-editor.ts` into `editor-api.ts` so both use it. No tool returns an OBS URL or key.
   - `preview` passes no user id, so it renders sample data, and gets a tighter limit of its own (20 a minute).
7. **Contract** `Docs/Specs/contracts/mcp.md`, and add it to `AGENTS.md`.
   - Tests: the design's scope matrix; another user's overlay is not found; a preview never carries live data.

## Stage 3: write tools and restore

Built.

1. **Migration:** `overlay_file_backups` and the same for styles (file, content or "was new", when). Additive.
2. **Store:** an agent save writes the backup first, in the same transaction, only if none exists. A person's save, upload, rename or delete of the file drops it.
3. **Tools:** `create_item`, `duplicate_item`, `write_file`, `edit_file`, `update_settings`. Owner only, `expectedEtag` required, no force, text files only. Descriptions say a save goes on air.
4. **Editors:** `GET …/backups`, `POST …/restore` (one file or all, owner only), and a marker and button in both editors.
   - Tests: several agent writes restore to the last person's version; restoring a new file removes it; a person's save clears the backup; a stale etag conflicts.

## Stage 4: live data

Built. `get_live` follows the car the user's dashboard shows (decided 2026-12-28), so a Live schedule counts.

1. **`strategy` section:** a pure builder from `StrategySnapshot` to display values with words for enumerations, under the car-data rules. Add it to the types catalogue as agent-only.
2. **`get_live(sections, nearby?)`:** the user's live view, through the same context builder and metrics as overlays. `no_session` when there is none; never call the sample path.
   - Tests: each section; no car data for the car gives nulls; no session.

## Stage 5: events

Built. Run end to end against a local server and `npm run sim`. Still to check on a real car: that `CarIdxSessionFlags` carries the blue bit, which needs a client release.

1. **`wait_for_events(cursor, types?, seconds)`:** `app.raceEvents.onPublish` into a small in-memory log for catch-up, filtered by `eventVisible`, formatted, 50 s at most, one waiter a token.
2. Publish the two alerts the server declares but never sends (added 2026-12-28), so the dashboard gets them too:
   - `session:safety_car_deployed` and `session:safety_car_cleared`: the `caution` bit of `SessionFlags` rising and falling. Server only. They fire with `session:flag_yellow` and the return to green.
   - `hero:blue_flag` and `hero:blue_flag_cleared`: the client publishes `CarIdxSessionFlags` (additive to `redis-streams.md`), and each analysed car's `blue` bit is watched. Needs a client release; older clients send no blue flag. **First check on a real car** that the bit appears there during a blue flag.
3. Offer only published types. A test fails if a type offered has no publisher.
4. A session change is reported and ends the old cursor. Waiters are released on `stop()` and when the token is revoked.
5. **Webhooks** (added 2026-12-28): the `mcp_webhooks` table, the delivery service, the three tools, the address rules and `mcp.webhookAllowedHosts`, and the webhook on the Agents page.
6. **End to end:** a real MCP client against `npm run sim`: read, write, restore, live, wait.

## Release

A minor version: everything here is additive.
