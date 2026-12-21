# Design: the Discord core (sub-project 7a)

**Status:** implemented 2026-12-21 as two stacked PRs (`feat/discord-1-core`, `feat/discord-2-features`) on `feat/endurance-schedule`. The by-hand checklist (§5) against a real bot is still to be run.
**Requirements:** `Docs/Product/endurance-schedule-requirements.md` section 16 (Discord), as widened by this spec: Discord is a general integration, and N2–N16 are the schedule alerts built on it in 7b.
**Builds on:** `Docs/Specs/session-bindings.md` (who is bound to a session, `SessionMembership`), `Docs/Specs/overlay-public-url-origin.md` (`api.publicUrl`).
**Scope:** `apps/server`, `apps/frontend`.

## Intent

iEngineer integrates with Discord through bots that belong to its users. Each user can connect their own Discord application, install its bot in the Discord servers they choose, and have it post for them. What a bot posts about, and what it may act on, is scoped to its owner's data.

Several features will use Discord: the schedule alerts first (7b), and later things like polls or slash commands. 7a builds the core they share, and proves it with two small features: a notification when the owner joins a session (posting works) and a test message with a Confirm button (clicks reach the server).

## Decisions

| Question                    | Decision                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope of Discord            | A general integration that features plug into. No voice and no LLM are built here; voice would need a gateway connection and its own design.                                                                                 |
| How clicks reach the server | Discord's HTTP interactions endpoint, signed with the application's public key. The server must have a public HTTPS address (`api.publicUrl`).                                                                               |
| Bots and users              | One bot (one Discord application) per user, installed in any number of Discord servers. Everything it does is scoped to its owner.                                                                                           |
| Library                     | `@discordjs/rest` (rate limits, retries) and `discord-api-types` (types). Not discord.js: its client is built around the gateway. Signatures are checked with Node's `crypto`.                                               |
| The bot token               | Encrypted in PostgreSQL (AES-256-GCM) with `discord.secretKey` from the server config. Write-only in the UI.                                                                                                                 |
| "Joined a session" trigger  | The server binding the owner to a live session (by their racing PC or iRacing account), once per user per session. Every session type, labelled.                                                                             |
| Where notifications go      | One channel the owner picks for their bot, from the servers it is installed in.                                                                                                                                              |
| The interaction test        | A **Send test** button in the bot settings posts a message with a **Confirm** button; a click is recorded and edits the message.                                                                                             |
| Room for the gateway later  | Features reach Discord only through a per-bot handle (`bot.rest` now). A gateway session, for voice or live poll votes, would be a second field on the same handle; Discord keeps sending clicks to the endpoint either way. |

## 1. Bots and their setup

### Server config

`discord.secretKey`: 32 random bytes, base64 (e.g. `secretKey: ${DISCORD_SECRET_KEY}`), which encrypts the bot tokens. Without it the integration is off: nothing is registered or mounted, every Discord route answers `404` (code `off` on the bot routes), and the settings page says that the server's administrator has to set it. Clicks also need `api.publicUrl`; without it a bot can post, and the page says that buttons will not work.

### Table `discord_bots`

One row per user:

| Column                                                 | What                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `user_id`                                              | Primary key; references `users`, deleted with the user.                         |
| `application_id`                                       | Unique: the interactions endpoint finds the bot by it.                          |
| `public_key`                                           | The application's Ed25519 public key (hex), for verifying interactions.         |
| `token_encrypted`                                      | The bot token: AES-256-GCM, as text: `v1.<iv>.<tag>.<ciphertext>` in base64url. |
| `bot_name`                                             | The bot user's name, for the page.                                              |
| `guild_id`, `channel_id`                               | Where notifications go; null until chosen.                                      |
| `endpoint_verified_at`                                 | When Discord's first signed PING reached the endpoint.                          |
| `token_rejected_at`                                    | When Discord last answered `401` to the token; cleared by a new token.          |
| `post_error`, `post_error_at`                          | The last failed post's reason; cleared by the next successful post.             |
| `test_nonce`, `test_message_id`, `test_sent_at`        | The current test message (§3).                                                  |
| `confirmed_at`, `confirmed_by_id`, `confirmed_by_name` | Its confirmation.                                                               |
| `created_at`, `updated_at`                             |                                                                                 |

### Setup

A **Discord** tab in Preferences (`/preferences/discord`), in steps:

1. **Token.** The owner creates an application in the Discord developer portal (the panel links the steps) and pastes only its bot token. The server checks it with `GET /applications/@me`, whose answer carries the application id and the public key (`verify_key`), so the owner copies neither. A refused token is a `400` with Discord's reason. Afterwards the token shows as "set", with **Replace** and **Disconnect**; it is never returned.
2. **Endpoint.** The panel shows the Interactions Endpoint URL, `<api.publicUrl>/api/v1/discord/interactions/<applicationId>`, to paste in the portal. Discord PINGs it when saved; the server answers and records `endpoint_verified_at`, and the panel shows "Discord reached the endpoint".
3. **Install.** The panel shows the install link: `https://discord.com/oauth2/authorize?client_id=<applicationId>&scope=bot&permissions=3072&integration_type=0` (view channel and send messages, installed to a server).
4. **Destination.** The panel lists the servers the bot is in, then their text channels, read with the bot's token. The owner picks one.
5. **Test** (§3).

**Disconnect** deletes the row and the token with it. The application stays in the owner's Discord account.

## 2. The core

Under `apps/server/src/entities/discord/`. It knows nothing about sessions or schedules.

### `DiscordBots`

- `botOf(userId)` and `botByApplication(applicationId)` return a `BotHandle`: `{ userId, applicationId, name, rest }`, where `rest` is an `@discordjs/rest` client holding the decrypted token. It keeps Discord's per-route rate-limit buckets and retries a 429 itself.
- Handles are cached in memory and dropped when the token is replaced or the bot disconnected.
- Features never hold a token or build a client: they get a handle. A gateway session, if a later feature needs one, joins `rest` on the handle.
- A `401` from Discord sets `token_rejected_at`; the panel then asks for a new token, and features skip the bot until it has one.

### `discord/secrets.ts`

Encrypts and decrypts tokens with `secretKey`. A token never reaches a log, an error or an API response.

### The interactions endpoint

`POST /api/v1/discord/interactions/:applicationId`, public (Discord calls it), so its signature is its only authentication:

1. Find the bot by application id, then verify the Ed25519 signature (`X-Signature-Ed25519`) over `X-Signature-Timestamp` plus the raw body, with that bot's public key. An unknown application, a missing header or a bad signature is `401`, before the body is parsed. Discord sends bad signatures on purpose to check this.
2. A PING (type 1) is answered `{ "type": 1 }`, and `endpoint_verified_at` is recorded.
3. A component click (type 3), and later a command (type 2), goes to the registry.

### `DiscordFeatures`, the registry

- A feature registers `onComponent(prefix, handler)`; `onCommand(name, handler)` follows when a feature needs it.
- A `custom_id` is `<prefix>:<data>`, at most 100 characters, so a button keeps working for as long as its feature honours its data, across restarts.
- A handler gets `{ bot, interaction, clicker: { id, name } }` (the clicker from `member.user`, else `user`) and returns Discord's interaction response.
- Discord needs a first response within 3 seconds. If a handler has not answered within 2.5 seconds, the registry sends a deferred update (type 6) and the handler's result edits the message afterwards.
- An unknown prefix gets an ephemeral reply: "This button no longer works."

### Off the live path

Features post fire-and-forget. A failure is logged and recorded on the bot (`post_error`, `token_rejected_at`), and never thrown into telemetry or session handling.

## 3. The two features

In `discord/features/`, each registered at startup, each using only the bot handle and the registry.

### "Joined a session" (`session-joined.ts`)

- `SessionMembership` gains `onJoined(listener)`, called once per user per session when it records a new binding (by client or by iRacing ID).
- The feature posts when the user has a bot with a destination and no rejected token.
- `discord_session_notices (user_id, session_key)`, primary key on both, keeps a restart from posting twice: it posts only when its insert adds the row.
- The message: "**Jordan Hayes** joined **Qualifying** · Sebring International Raceway · Porsche 911 GT3 R (992) · `<t:unix:t>`". Every session type posts, offline testing included, labelled with its name. The details come from the live session; a missing one is left out, never guessed.
- A `403` or `404` (no permission, channel deleted) sets `post_error`; the next successful post clears it.

### Send test with Confirm (`test-message.ts`)

- `POST /api/v1/discord/bot/test` posts to the destination: "Test from iEngineer: press Confirm to check that buttons reach the server", with a green **Confirm** button (`custom_id` `test:<nonce>`). The nonce is random and stored with `test_message_id` and `test_sent_at`; a new test replaces it and clears the last confirmation.
- A click with the current nonce records `confirmed_at`, `confirmed_by_id` and `confirmed_by_name`, and answers `UPDATE_MESSAGE` (type 7): "Confirmed by Alex at `<t:unix:t>`", the button removed. A click with an older nonce gets an ephemeral "This test was replaced by a newer one."
- Anyone in the channel can confirm: no Discord account is linked to an iEngineer user yet. The record says who.
- While a test is pending, the panel re-reads the bot's status every 3 seconds, for at most 2 minutes, then shows "Sent at … · Waiting for a click" or "Confirmed by Alex at …".

## 4. API and page

Signed in; each route acts on the caller's own bot. All answer `404` while `discord.secretKey` is unset.

| Route                                                          | What                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/discord/bot`                                      | The bot's status, without its token: name, application id, the endpoint URL and install link, `endpoint_verified_at`, the destination, the last test and confirmation, `post_error`, `token_rejected_at`. `404` while none is connected. |
| `PUT /api/v1/discord/bot` `{ token }`                          | Connect or replace; `400` with Discord's reason when refused.                                                                                                                                                                            |
| `DELETE /api/v1/discord/bot`                                   | Disconnect.                                                                                                                                                                                                                              |
| `GET /api/v1/discord/bot/guilds`, `.../guilds/:id/channels`    | The servers the bot is in; a server's text channels.                                                                                                                                                                                     |
| `PUT /api/v1/discord/bot/destination` `{ guildId, channelId }` | Where notifications go; refused for a server the bot is not in or a channel that is not a text channel there.                                                                                                                            |
| `POST /api/v1/discord/bot/test`                                | Send the test message; `409` without a destination.                                                                                                                                                                                      |

`Docs/Specs/contracts/discord.md` holds the endpoint, the `custom_id` rule and this API.

The **Discord** tab in Preferences shows the steps of §1 with each one's state, and errors where they happened. It is an owner setup screen: reachable on a phone and not breaking there, not designed for it (M7).

## 5. Testing

- **Unit:** token encryption round trip, and a wrong key failing; signature checks with a key pair made in the test (valid, tampered body, wrong key, missing headers); `custom_id` parsing; the registry's dispatch and its 2.5 s deferral.
- **Orchestration**, `@discordjs/rest` stubbed: connecting, and a refused token; send test, then a click with the current nonce and with an older one; the session notice posting once, and not again after a restart; `post_error` and `token_rejected_at` set and cleared.
- **Endpoint**, through Express with signed requests: PING, a click, each `401`.
- **E2E:** none yet; CI cannot receive Discord's clicks. A configurable Discord API base URL pointing at a fake would allow it later.
- **By hand**, against a real bot and server:
  1. Connect with a bot token; the panel shows the bot's name.
  2. Paste the endpoint URL in the portal and save; the panel shows that Discord reached it.
  3. Install the bot with the link; pick a server and channel.
  4. Send test; the message appears with Confirm. Press it: the message turns into "Confirmed by …" and the panel shows it.
  5. Start an iRacing session (or `npm run sim` as the owner's client): the channel gets "… joined Practice …". Restart the server mid-session: no second post.
  6. Reset the token in the portal; the next post marks it rejected, and the panel asks for a new one.

## 6. Rollout

Stacked PRs on `feat/endurance-schedule`:

1. `feat/discord-1-core`: this spec and the scope changes; the config key, `discord_bots`, secrets, `DiscordBots`, the endpoint and registry, the bot API, the contract, and the panel's token, endpoint, install and destination steps.
2. `feat/discord-2-features`: `SessionMembership.onJoined`, `discord_session_notices`, the session notice, Send test with Confirm, and the panel's test step.

The scope changes in PR 1: `AGENTS.md` and requirement N1 no longer limit Discord to one-way schedule alerts; `Docs/plans/endurance-schedule-plan.md` splits row 7 into 7a (this spec) and 7b (the schedule alerts, N2–N16 and R2, built on 7a).

## Results

- **PR 1:** `discord.secretKey` (`discordSecretKeyOf`), `discord_bots`, token sealing (`secrets.ts`), the signature check (`signature.ts`), `DiscordBots` with its `BotHandle`, the `DiscordFeatures` registry with the 2.5 s deferral, the public interactions endpoint (raw body, `401` before parsing), the bot API, the contract (`Docs/Specs/contracts/discord.md`), and the Discord tab in Preferences (token, endpoint, install, destination).
- **PR 2:** `SessionMembership.onJoined`, `discord_session_notices`, the "joined a session" notice, Send test with Confirm (`POST /api/v1/discord/bot/test`), and the tab's test step with its bounded poll.
- Tests for each, with the Discord REST client stubbed (`discordRest.create`) and interactions signed by a test key pair; the DAO against PostgreSQL in `test/integration/discord-bots.test.ts`.

## Deviations

- **Preferences, not My settings:** in the frontend "My settings" is the per-schedule drawer, so the panel is a Discord tab at `/preferences/discord`.
- **An `off` code:** the bot routes answer `404` with `details.code: "off"` while Discord is off, so the page tells "not set up on this server" from "no bot connected" (also `404`).
- **The token's format:** text, `v1.<iv>.<tag>.<ciphertext>` in base64url; the ORM has no byte columns in use.
- **The test in the status:** `GET /bot` gives the last test as one `test` object (`sentAt`, `confirmedAt`, `confirmedBy`).
- **Claimed before posting:** the session notice is claimed in `discord_session_notices` before it posts, so a post that fails is not retried; the failure is shown on the tab instead.
- **Features beside the core:** the test feature reads and writes its fields through `DiscordBotsDao` directly, beside the core, since they are columns of `discord_bots`.
