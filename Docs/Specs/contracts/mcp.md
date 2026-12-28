# Contract: MCP endpoint

**Status:** Current (2026-12).
**Producer:** the server (`apps/server/src/mcp/`).
**Consumers:** users' LLM agents (any MCP client that can send a header).
**Design:** `Docs/Specs/mcp-server.md`.

## Transport

- `POST /mcp`, MCP Streamable HTTP, without MCP sessions: every request stands alone and answers JSON.
- `Authorization: Bearer ie_mcp_…`, a token from `/preferences/agents`. Cookies are never read, and no other route accepts these tokens.
- A request with an `Origin` other than `api.publicUrl` (or, unset, the request's own address) is refused.
- A body of up to 10 MB, read only after the token is checked.

| Status | When                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------ |
| `401`  | No token, or one that is unknown, revoked, expired, or whose user has not used the web app for 30 days |
| `403`  | Another origin                                                                                         |
| `404`  | Authentication is not configured, or a path below `/mcp`                                               |
| `405`  | Any method but `POST`                                                                                  |
| `429`  | More than 120 requests a minute for one token                                                          |
| `503`  | The token cannot be checked (database down)                                                            |

Each refusal is a JSON-RPC error body.

## Scopes and tools

A token's server has only its scopes' tools: the rest are neither listed nor callable.

| Scope                               | Tools                                                                                                                                                                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| any                                 | `get_reference(topic)`: `fields`, `concepts`, `explorer`                                                                                                                                                                                |
| `overlays:read` or `overlays:write` | the `authoring` topic, `list_items`, `get_item(kind, path)`, `read_file(kind, path, file)`, `preview(overlay, buffers?, style?)`                                                                                                        |
| `overlays:write`                    | `create_item(kind, slug, name, width?, height?)`, `duplicate_item(kind, path, slug, name)`, `write_file(kind, path, file, content, expectedEtag)`, `edit_file(kind, path, file, edits, expectedEtag)`, `update_settings(kind, path, …)` |
| `live:read`                         | the `live` topic, `get_live`, `wait_for_events`, `set_event_webhook`, `get_event_webhook`, `remove_event_webhook`                                                                                                                       |

The reference topics are also resources, `iengineer://reference/<topic>`.

A tool answers one text block: JSON, or Markdown for `get_reference`. A failure the agent can act on (not found, invalid, limit, unavailable) is `isError` with the message; anything else says only that the server could not do it.

## Live data

`get_live` reads the view the caller's dashboard shows (`browser-feed.md`): a Live schedule's car, else their own. It answers `meta { generatedAt, ageMs, stale }` and the sections asked for (default `session`, `player`): the overlay data of `overlays.md` with the user's own metrics, `nearby` (cars ahead and behind by overall position, default 3 each way), and `strategy` (`LiveStrategy` in `packages/types`). Without a view it answers `{ "status": "no_session" }`, never sample data. Car data is null for a car that sends none.

## Events

`wait_for_events(cursor?, types?, seconds?)` answers `{ events, cursor, sessionChanged? }` or `{ status: "no_session" }`: at once when there are events after the cursor, else when one arrives or after `seconds` (at most 50). One wait a token. An event is `AgentEvent` in `packages/types`; only the types in `AGENT_EVENT_TYPES` are offered, and `hero:*` only for the car of the caller's view. The log is in memory.

## Webhooks

One per token (`mcp_webhooks`, removed with it). `set_event_webhook(url, types?)` answers the signing secret once. Each delivery is one `POST` of an `AgentEvent` with `id` and `sessionKey`, or `session:started` / `session:ended`. Headers: `x-iengineer-timestamp` (seconds) and `x-iengineer-signature` (`sha256=<hex HMAC-SHA256 of "<timestamp>.<body>">`). 2xx within 5 s is delivered; else two more tries (after 1 s and 5 s). Queue of 100 a webhook, oldest dropped; redirects not followed. A public HTTPS address, or a host in `mcp.webhookAllowedHosts`; checked at set and at every delivery, and the checked address is the one connected to. Nothing is sent for a token `verify` would refuse. The browser reads a token's webhook in `GET /api/v1/agent-tokens` and removes it with `DELETE /api/v1/agent-tokens/:id/webhook`.

## Rules

- Access is the editor's (`overlays.md`): owner and viewers, with the user's groups from their last web request. No access is "not found".
- `get_item` returns settings, access and the file list, never viewers or contents. `read_file` returns text files only, with the `etag`.
- `preview` renders with sample data and belongs to no user, so it never shows a live session. It answers `{ url, data: "sample", error }`; `url` needs no sign-in and lasts 10 minutes. It starts with `api.publicUrl`, else the address the request came to. 20 a minute a token.
- No tool reads or resets an OBS URL key, shares, deletes or uploads.
- Writes change only the user's own items, under the editor's limits and file rules; text files only. A save is on air at once.
- `write_file` needs the file's `etag` (`null` for a new file) and `edit_file` the current one; there is no force. `edit_file` replaces passages that each occur exactly once, and saves nothing otherwise.
- `update_settings` changes the name, and an overlay's size, `pollMs`, `live` and `stylePath` (a style the user can see). Never the slug. These changes are not kept for restore.
- Before an agent first changes a file, the server keeps the version there (none, for a new file). Later agent writes keep that copy. A person saving, uploading, renaming or deleting the file drops it. The owner restores from the web editor (`overlays.md`, Editor API); no tool restores.
- Each call logs the token's id, the tool and the outcome, never the token.
