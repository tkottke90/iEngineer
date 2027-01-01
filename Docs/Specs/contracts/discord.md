# Contract: Discord bots

**Design:** `Docs/Specs/discord-core.md`. **Owner:** `apps/server` (`src/entities/discord/`, `src/handlers/discord*.ts`).

Each user connects one Discord application (their bot). The server stores its token sealed with `discord.secretKey`, posts through it, and receives its interactions at a signed endpoint. Discord's ids (snowflakes) are strings throughout.

## Off

Without `discord.secretKey` the server has Discord off. Every route below answers `404`; the bot routes say why with `details.code: "off"`, which the client tells apart from `not_found` (no bot connected).

## The interactions endpoint

`POST /api/v1/discord/interactions/:applicationId`, public: Discord calls it, and its signature is the only authentication.

| Step  | Rule                                                                                                                                                                                                                                                                                          |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Body  | Read raw (`express.raw`, mounted before the global JSON parser), at most 100 kB: the signature covers its exact bytes.                                                                                                                                                                        |
| Bot   | The connected bot whose application id is `:applicationId`.                                                                                                                                                                                                                                   |
| 401   | No such bot, a body that is not raw, a missing `X-Signature-Ed25519` or `X-Signature-Timestamp`, or a signature that does not verify: Ed25519 over the timestamp followed by the body, with the bot's public key. Decided before the body is parsed. Discord sends bad signatures on purpose. |
| PING  | Type 1 is answered `{ "type": 1 }` and records `endpoint_verified_at`: the owner saved the URL in the developer portal.                                                                                                                                                                       |
| Click | Type 3 goes to the feature that registered the `custom_id`'s prefix (below); the answer is that feature's interaction response.                                                                                                                                                               |
| Other | Answered with an ephemeral "This is not supported yet."                                                                                                                                                                                                                                       |

### `custom_id`

`<prefix>:<data>`, at most 100 characters. The prefix names the feature (`[a-z][a-z0-9-]*`); the data is the feature's own. A button keeps working for as long as its feature honours its data, across restarts. An unknown prefix is answered with an ephemeral "This button no longer works."

### The 3 s deadline

Discord drops an interaction not answered within 3 s. A feature that has not answered within 2.5 s is answered "deferred update" (type 6) on its behalf; its answer then edits the message (`PATCH /webhooks/{application}/{token}/messages/@original`) or, for a new message, follows up (`POST /webhooks/{application}/{token}`), with the interaction's token, valid 15 minutes.

## The bot API

Signed in (`requireUser`); each route acts on the caller's own bot. Errors are `{ message, details: { code } }`; `message` is for the user and never holds a token.

| Route                                                          | Answer                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/discord/bot`                                      | `DiscordBotStatus` (`packages/types/src/discord.ts`). `404 not_found` while no bot is connected.                                                                                                                                                                                                                                                                                                                          |
| `PUT /api/v1/discord/bot` `{ token }`                          | Connects the caller's bot, or replaces its token: `DiscordBotStatus`. The token is checked with Discord (`GET /applications/@me`), which gives the application id, public key and bot name. `400 invalid` when Discord refuses it, `409 conflict` when another account has connected that application, `503 unavailable` when Discord cannot be reached. The same application keeps its destination; another starts over. |
| `DELETE /api/v1/discord/bot`                                   | `204`; the token is deleted. `404 not_found` without a bot.                                                                                                                                                                                                                                                                                                                                                               |
| `GET /api/v1/discord/bot/guilds`                               | `DiscordGuild[]`: the servers the bot is in.                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /api/v1/discord/bot/guilds/:guildId/channels`             | `DiscordChannel[]`: the server's text and announcement channels, in Discord's order. `400` for an id that is not a snowflake.                                                                                                                                                                                                                                                                                             |
| `POST /api/v1/discord/bot/test`                                | Posts a message with a Confirm button (`custom_id` `test:<nonce>`) to the chosen channel: `DiscordBotStatus`, its `test` starting over. `409 conflict` without a destination or when Discord refuses the post, `400 invalid` for a refused token. A click with the latest nonce records the confirmation and turns the message into "Confirmed by …"; an older one is answered privately.                                 |
| `PUT /api/v1/discord/bot/destination` `{ guildId, channelId }` | `DiscordBotStatus`. `400 invalid` for a server the bot is not in or a channel it cannot post in.                                                                                                                                                                                                                                                                                                                          |

A call to Discord that it refuses with `401` marks the token rejected (`tokenRejectedAt`) until a new one is given; a post refused with `403` or `404` is recorded as `postError` until a post succeeds.

## Install link

`https://discord.com/oauth2/authorize?client_id=<applicationId>&scope=bot&permissions=3072&integration_type=0`: a guild install asking for View Channel and Send Messages (`discordInstallUrl`).

## Connecting an account

Design: `Docs/Specs/discord-schedule-alerts.md`. One Discord application per server (`discord.oauth`), OAuth2 with scope `identify`. Signed in; each route acts on the caller.

| Route                               | Answer                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------ |
| `GET /api/v1/discord/link`          | `DiscordLinkStatus`: whether the server can connect accounts, and the caller's account name.                                                          |
| `GET /api/v1/discord/link/start`    | A redirect to Discord's consent page; `state` is signed, names the caller and lasts 10 minutes. `404 off` without `discord.oauth` or `api.publicUrl`. |
| `GET /api/v1/discord/link/callback` | A redirect to `/preferences/discord?link=ok                                                                                                           | taken | failed`. `taken`: another user has that account. |
| `DELETE /api/v1/discord/link`       | `204`; forgets the account.                                                                                                                           |

The redirect URL registered with Discord is `<api.publicUrl>/api/v1/discord/link/callback`. No Discord access token is kept.

## Schedule alerts

| Route                                                 | Answer                                                                                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/schedules/:id/alerts`                    | Members: `ScheduleAlertsStatus` (the channel, why none are sent, unlinked members, current alerts and acknowledgements; the post error to the owner only). |
| `PUT /api/v1/schedules/:id/discord` `{ destination }` | The owner, not once Completed: sets or clears the channel, checked against their bot.                                                                      |

A turn alert's button has `custom_id` `schedule:<alert id>`. It acts only when clicked through the bot of the schedule's owner, by the Discord account of the addressed member; anyone else is answered privately, as is a click on a replaced alert. The schedule's room gets `schedule:update { id, kind: 'alerts' }` when alerts are sent or acknowledged.

## Plan updates

Design: `Docs/Specs/discord-plan-alerts.md`. One message to a Final or Live schedule's channel, "Plan update · <name>": whether it went off plan, then one line per affected member (assignment changes, moved times, fair share). It has no buttons. `allowed_mentions.users` lists only the linked members named. Text is cut at 2,000 characters with a count of the members left out. At most one every 10 minutes, after 2 minutes without an edit; going off plan is sent at once.

## Repair alerts

Design: `Docs/Specs/discord-repair-alerts.md`. Messages to a Live schedule's channel with no mentions: the question, and "Repair finished". The question's buttons have `custom_id` `repair:<schedule id>:<stop entry, ms>:y|n`. A click acts only through the schedule owner's bot and from a Discord account a member has connected; the first answer is written as the stop's `repair` correction (`true` or `false`) and the buttons are removed. Anyone else, and a later click, are answered privately.

`POST /api/v1/schedules/:id/discord/test` (the owner) posts the test message, with its Confirm button, to the schedule's channel: `204`. `ScheduleAlertsStatus.buttons` is `no_public_url` or `unverified` when a click cannot reach the server; alerts post either way.
