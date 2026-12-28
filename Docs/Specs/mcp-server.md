# Design: MCP server for user agents

**Status:** Approved (2026-12-27). Plan: `Docs/plans/mcp-server-plan.md`.
**Scope:** `apps/server` (the MCP endpoint, tokens, one migration), `apps/frontend` (a Preferences page, a restore control in the two editors), `packages/types` (catalogue additions).

Points marked **(call)** were settled by the designer, not asked for. Check those.

## Intent

Writing overlays and styles has a steep learning curve. A user connects their own LLM agent to the server so it can write them with the user, and can follow the user's live race, answering questions and speaking up when something happens.

## Goals

1. An agent can learn how overlays work from the server itself: the field reference, the template syntax and the page API.
2. An agent can read, create, edit and preview the user's overlays and styles.
3. An agent can read the user's live session, formatted as overlay data is, and wait for race events.
4. An agent never has more access than the user. Each token is limited to the scopes the user ticked.
5. An agent is offered only the tools its scopes allow, to keep its context small.

## Non-goals

- Camera, OBS, shots, triggers, Discord, schedules, Data Explorer queries and metric editing.
- Deleting, renaming, sharing, and overlay URLs (**call** for renaming).
- OAuth. It can be added later without changing scopes or tools.
- Showing the agent what an overlay looks like. A preview reports template errors only.
- A real-time spotter. Answers take seconds, and alerts work only in a client that keeps calling the wait tool.

## Anti-goals

The feature has failed if any of these happen:

- an agent reaches something its user cannot;
- an agent ruins an on-air overlay with no way back;
- sample data is presented as the user's live race;
- raw iRacing values (SDK names, sentinels, bit fields) reach the agent.

## Prerequisite: templates must not run server code

Nunjucks is not a sandbox: a template could run JavaScript on the server, through inherited members or through names pasted into the compiled code. MCP would have handed that to tokens and to LLMs. Fixed ahead of this work (`apps/server/src/entities/overlays/sandbox.ts`, `overlays.md` §10); this design depends on it staying.

Server renders also run in a child process with time and memory limits (`overlays.md` §10), so a bad template fails alone. A few processes are shared by everyone, so the agent's previews need a rate limit of their own.

## Prerequisite: overlay scripts must not act as the user

Overlay and preview pages are served from the server's own origin, so a script in one could use the sign-in of whoever opened it. Fixed ahead of this work: every overlay page and served file is sandboxed (`overlays.md` §10). This design depends on it staying.

## Approaches

|                | What it is                                         | Trade-off                                                                                                            |
| -------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **A (chosen)** | MCP endpoint in the server, with scoped API tokens | Least to build and easy to revoke. A long-lived secret sits in a config file, and OAuth-only clients cannot connect. |
| B              | The same endpoint with OAuth login                 | Nothing to paste. Needs an authorization server: the server is only an OIDC client today.                            |
| C              | A separate local MCP program calling the REST API  | Users must install it, claude.ai cannot use it, and the API would still need token auth.                             |

A was picked by the owner. A client secret used to fetch tokens (client credentials) was dropped: Claude's connectors do not support it.

## Endpoint

- `POST /mcp` in the server, MCP Streamable HTTP, using the official TypeScript SDK, without server-side MCP sessions (**call**).
- `Authorization: Bearer <token>` only. Cookies are ignored here, and MCP tokens are refused by every other route.
- With authentication unconfigured the endpoint is off. No new config key (**call**).
- Validate `Origin` as the MCP specification requires. The route must not fall through to the web app (`CLIENT_ROUTES`), and the Vite dev proxy needs it.
- Every call is logged with the token's id, the tool and the outcome, never the token.
- A limit of 120 calls a minute per token, and one waiting `wait_for_events` per token (**call**).

## Tokens

- Made on a new page, **Preferences → Agents**, by the signed-in user: a name, the scopes, an expiry.
- Expiry is 30, 90 (default) or 365 days. There is no "never" (**call**). At most 10 tokens a user (**call**).
- The value (`ie_mcp_` plus 32 random bytes) is shown once. The server stores only its SHA-256 hash.
- The list shows name, scopes, created, expires and last used, and revokes. A token cannot be edited: revoke and make another (**call**).
- The page shows the server's MCP address and how to add it to Claude Code and to a Claude connector. It warns that on a Claude Team or Enterprise plan a connector's token is [shared by every member](https://claude.com/docs/connectors/building/authentication), so it must not be added there (**call**).
- A token stops working when its user has not used the web app for 30 days, and works again after they sign in (**call**). A user removed at the sign-in provider never signs in again, and the server has no way to delete users.

## Scopes

| Scope            | Allows                                                               | Default |
| ---------------- | -------------------------------------------------------------------- | ------- |
| `overlays:read`  | Read and preview overlays and styles the user can see                | on      |
| `overlays:write` | Create and change the user's own overlays and styles. Includes read. | off     |
| `live:read`      | The user's live session and its events                               | off     |

`tools/list` returns only the tools of the token's scopes, and `tools/call` checks the scope again.

## Permissions

- Overlay tools use the same checks as the editor routes (`accessOf`): viewers read and preview, only the owner writes. No access answers as not found.
- Group access uses the groups saved at the user's last web request. **Limit:** removing a user from a group at the provider reaches their token only after they next use the web app.
- Live tools use the user's own live view (`SessionMembership.liveViewOf`) and the same car-data rules as their overlays. An admin's `live:select` pick is not followed.

## Tools

Names are indicative.

| Scope | Tool                                       | Does                                                                                                            |
| ----- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| any   | `get_reference(topic)`                     | See Reference                                                                                                   |
| read  | `list_items`                               | Overlays and styles, with the user's access to each                                                             |
| read  | `get_item`                                 | Settings and the file list                                                                                      |
| read  | `read_file`                                | One text file, with its etag. Binary files are not returned.                                                    |
| read  | `preview`                                  | Renders unsaved buffers with sample data; returns template errors (file, line, message) and the preview address |
| write | `create_item`                              | A new overlay or style                                                                                          |
| write | `duplicate_item`                           | A copy to work on, safe from the live one                                                                       |
| write | `write_file`                               | A whole text file, with `expectedEtag`                                                                          |
| write | `edit_file`                                | Text replacements, with `expectedEtag` (**call**: saves tokens)                                                 |
| write | `update_settings`                          | Name, size, poll rate, live, attached style. Not the slug.                                                      |
| live  | `get_live(sections)`                       | See Live data                                                                                                   |
| live  | `wait_for_events(cursor, types?, seconds)` | See Events                                                                                                      |

- An agent cannot force a save. A stale `expectedEtag` is a conflict, and the agent reads again.
- Text files only; no uploads (**call**).
- **A preview made through MCP uses sample data only** (**call**). The preview address needs no sign-in, so live data there would get round `live:read`. The tool says the data is a sample.
- The store's limits and validation apply unchanged.

## Saves and restore

Overlay saves overwrite, and live overlays reload at once. So an agent's change must be reversible.

- Before an agent first changes a file, the server keeps the user's version of it. Later agent writes keep that same copy, so the copy is always the last version a person saved.
- A person saving the file discards the copy.
- A file the agent created is marked as new: restoring removes it.
- The editors show which files an agent changed and restore one, or all, with a button. Owner only.
- Settings changes are not kept (**call**).
- Stored in PostgreSQL by one additive migration, so it survives a restart.

The write tool descriptions tell the agent that saving goes on air and to preview first.

## Live data

`get_live` returns the overlay data contract (`OverlayContext`) for the user's live view, cut to the sections asked for:

`session`, `player` (with `telemetry`, `laps`, `fuel`), `nearby` (cars ahead and behind, count given), `standings`, `battles`, `metrics` (the built-ins and the user's own), `strategy`.

- Default: `session` and `player`. `standings` is the whole field and large; the description says so.
- Every answer carries `meta` (age and `stale`).
- With no live session the answer is `no_session`. Never sample data.
- Without car data for the user's car, those parts are null, as in overlays.
- **`strategy` is new** (**call**): pit window and recommendation, pit service and last stop, as display-ready values with words for enumerations. Overlay data lacks it. It is for agents only; templates do not get it. It follows the car-data rules and is described in the reference.

## Events

Changed 2026-12-28 (approved): webhooks were added beside `wait_for_events`, and the safety car and blue flag alerts are now published.

- Only types the server actually publishes are offered and documented (**call**). `hero:pit_limiter_active` and `source:upgraded` are declared but never published.
- Events are those the caller's dashboard view shows (`eventVisible`): `hero:*` only for the viewed car.
- Without `types`, both paths carry `session:*` and `hero:*`; `competitor:*` and `gap:*` only when asked for.
- Each event is formatted: type, lap, session time, car number, driver name and a short sentence. Internal payloads are not passed through.
- **`wait_for_events`** answers at once when there are events after `cursor`, else waits up to 50 seconds and answers empty, with a new cursor. Without a cursor it starts from now. One wait a token: a newer one ends the older. A change of session is reported and the old cursor stops applying.

### Webhooks

For an agent service of the user's own that can receive HTTP requests. Chat agents (Claude and the like) cannot.

- A `live:read` token sets, reads and removes one webhook with `set_event_webhook`, `get_event_webhook` and `remove_event_webhook`. Setting replaces it and makes a new signing secret, answered once.
- It lasts as long as its token, across sessions and restarts (a change from removing it at session end, which would have the service register before every session). It goes with the token. Nothing is sent while the token would be refused.
- The server sends one signed JSON POST per event, plus `session:started` and `session:ended` as the caller's view gains and loses a session.
- In order for each webhook, with a few retries, from a bounded queue that drops the oldest. Delivery never delays the analysis.
- **Where it may point:** a public address over HTTPS. Private, loopback and link-local addresses are refused unless the operator lists the host in `mcp.webhookAllowedHosts`, which also allows plain HTTP. Redirects are not followed, and the address connected to is the one that was checked.
- The Agents page shows each token's webhook and last delivery, and removes it.

## Reference

`get_reference` serves what a user reads at `/data-explorer/reference`, from the same catalogue in `packages/types`, so they cannot differ. Also as MCP resources.

| Topic     | Content                                                                  | Offered with |
| --------- | ------------------------------------------------------------------------ | ------------ |
| fields    | Overlay fields, their meanings and units                                 | any scope    |
| concepts  | The rules behind the numbers (no data vs 0, car data, stints…)           | any scope    |
| explorer  | Sources and fields behind metrics                                        | any scope    |
| authoring | Template syntax, filters, charts, the page API, styles, a worked example | read         |
| live      | The live sections, event types and webhook deliveries                    | live         |

**authoring** is new writing (**call**). The field list alone does not teach anyone to write an overlay. It is checked against the code where possible (filter and chart names).

## Security

- **Text from strangers.** Driver and team names come from other iRacing users and can carry instructions aimed at an LLM. With `live:read` and `overlays:write` on one token, that could steer an agent into changing an overlay, including its scripts. Scripts in an overlay run on the server's own origin. **(call)** Allow the combination, warn when the token is made, and label these strings as data in tool descriptions.
- A leaked token gives its scopes until it expires or is revoked. No tool deletes, shares or reads overlay URL keys. That limit depends on the two prerequisites above.
- A claude.ai connector needs the server reachable over public HTTPS.

## Testing

- Each tool against each scope set: absent from the list and refused on call without its scope.
- A user's token against another user's overlay: not found.
- Restore after several agent writes returns the last human version.
- `get_live` with no session returns `no_session`.
- One end-to-end run with a real MCP client against the simulator.

## Left to the builder

Module layout, table and column names, tool schemas and wording, the cursor's form, response size cuts, the page's layout, and the new wire contract `Docs/Specs/contracts/mcp.md`.
