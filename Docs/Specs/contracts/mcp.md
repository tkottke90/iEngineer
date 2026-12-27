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

| Scope                               | Tools                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| any                                 | `get_reference(topic)`: `fields`, `concepts`, `explorer`                                                                         |
| `overlays:read` or `overlays:write` | the `authoring` topic, `list_items`, `get_item(kind, path)`, `read_file(kind, path, file)`, `preview(overlay, buffers?, style?)` |
| `live:read`                         | none yet                                                                                                                         |

The reference topics are also resources, `iengineer://reference/<topic>`.

A tool answers one text block: JSON, or Markdown for `get_reference`. A failure the agent can act on (not found, invalid, limit, unavailable) is `isError` with the message; anything else says only that the server could not do it.

## Rules

- Access is the editor's (`overlays.md`): owner and viewers, with the user's groups from their last web request. No access is "not found".
- `get_item` returns settings, access and the file list, never viewers or contents. `read_file` returns text files only, with the `etag`.
- `preview` renders with sample data and belongs to no user, so it never shows a live session. It answers `{ url, data: "sample", error }`; `url` needs no sign-in and lasts 10 minutes. 20 a minute a token.
- No tool reads or resets an OBS URL key, shares or deletes.
- Each call logs the token's id, the tool and the outcome, never the token.
