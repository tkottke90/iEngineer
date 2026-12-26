# Design: OBS connection and manual switching

**Status:** Implemented; scene switching tried by hand on real OBS. A second PC, a `wss://` proxy and a remote client are not confirmed. Results and deviations are at the end.
**Scope:** `apps/tauri-client`, `apps/server`, `apps/frontend`, `packages/types`, `infra/redis`.
**Builds on:** `contracts/camera.md` (the relay pattern), `client-redis-credentials.md`, `desktop-identity.md`.
**Issue:** #21 (OBS control).

Lines marked _(my call)_ were not discussed. Check them.

## Intent

A user sees and controls their own OBS from iEngineer: which scene is on air, which scenes and transitions there are, and a switch they can run. Some users' OBS is on a different network from the server.

This is the first of three specs:

1. **This one:** the connection and manual switching.
2. Queue a scene and camera change together, with history and switching back.
3. Stream delay and its calibration, and triggers from race events (pit entry and exit).

Spec 3 needs the server to start actions by itself, so the server's send path here must not depend on a browser socket.

## Goals

- See the current program scene, all scenes, and all transitions.
- Switch scene, with a chosen transition and duration.
- Show changes made in OBS itself.
- Say clearly why it does not work when it does not.
- Only the owner sees or controls their OBS.

## Non-goals

- Anything from specs 2 and 3.
- Starting or stopping the stream or recording, sources, audio, scene thumbnails.
- The server connecting to OBS directly.
- Sharing control with other people, admins included.
- macOS or Linux clients. The client ships for Windows only, so the machine running it must be Windows. It does not have to run iRacing.

## Approaches

| Approach                  | Trade-off                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Client relay (chosen)** | Works for remote users and keeps the OBS password on their machine. Needs a running client and more code. |
| Server connects to OBS    | Nothing to install. Remote users need a tunnel or VPN, and the server stores their passwords.             |
| Both                      | Covers every setup, with two paths to build and support.                                                  |

Connecting from the browser was ruled out: no server automations, no remote operator, and `ws://` is blocked from an `https://` page.

```
browser ⇄ server ⇄ Redis ⇄ client ⇄ ws(s)://OBS
```

## 1. Client

- A new **OBS** section in Settings: an on/off switch (**off by default**), the address (default `ws://127.0.0.1:4455`), the password, and a status line.
- `ws://` and `wss://` are accepted. obs-websocket itself has no TLS, so `wss://` means the user runs a TLS proxy in front of it. Certificates are checked against the system's trust store; there is no skip option _(my call)_.
- The password is stored in the OS keychain, never in `config.json` or logs, and never leaves the machine.
- OBS control belongs to the account that turned it on. When another account signs in on the same PC, it is turned off and the saved password is deleted _(my call)_.
- Settings are changed in one place, through `set_*` commands like the camera switches.
- Protocol: obs-websocket 5.x. The connection runs only while OBS control is on and the client is signed in.
- On a drop, it reconnects with backoff (1 s doubling to 30 s). On a refused password it stops retrying until the settings change, and says so.
- The client's Redis connection and its OBS connection fail independently.

## 2. Messages

The contract goes in a new `contracts/obs.md`. Rust is the source of truth for the payloads.

| Channel                  | Direction       | Content                                   |
| ------------------------ | --------------- | ----------------------------------------- |
| `obs:state:<clientId>`   | client → server | Full state, on every change and every 2 s |
| `obs:command:<clientId>` | server → client | A switch request                          |
| `obs:ack:<clientId>`     | client → server | One ack per command                       |

- **State:** `status`, the current scene, the scene list in OBS's order, the transition list, the selected transition and its duration. `status` is one of `disabled`, `connecting`, `unreachable`, `auth_failed`, `incompatible`, `connected`. Lists are empty unless `connected`.
- State also carries the PC's computer name, which the web page uses to name the client _(my call)_. The "Streaming PC" in the sketch below is such a name.
- The server keeps state in memory and drops it after 6 s of silence. A server restart refills it within 2 s.
- **Command:** `id`, scene name, and optional transition name and duration.
- The client sets the transition and duration first, then the program scene. This changes OBS's selected transition, as choosing it in OBS would.
- A scene that has its own transition override in OBS uses that override. The web page does not show overrides _(my call)_.
- **Ack:** `applied` only when OBS accepts the switch; otherwise `rejected` with OBS's reason, or the status that stopped it.
- Unlike the camera channel, every channel is per client, and each client's Redis user may touch only its own. No client can read another's commands or fake its state _(my call)_. `CLIENT_ACL_RULES` becomes a function of the client id. The shared development user in `infra/redis/start.sh` gets `obs:*` patterns, and the test that compares the two changes with it.
- The server takes the client id from the channel name, not from the payload.

## 3. Server

- An OBS service holds each client's state and runs commands. It has no database tables.
- Its "switch" method takes a user id and a request, with no socket involved. Spec 3's triggers call it.
- A user reaches only clients that `ClientRegistry.ownerOf` says are theirs.
- WebSocket events `obs:subscribe`, `obs:unsubscribe` and `obs:set`, and `obs:changed` pushes to the owner's subscribed sockets. All need a signed-in user.
- OBS state is not part of `DashboardDTO`: it belongs to a user, and works with no live session.
- Each request ends in exactly one outcome: `applied`, `rejected`, `invalid`, `not_connected`, `disabled`, `obs_unavailable`, `not_delivered` or `timeout` (no ack in 5 s). `timeout` means unknown; the page then shows whatever the next state reports.
- Nothing is queued or retried. A switch that runs late on air is worse than one that fails.

## 4. Web app

A new **OBS** page under Stream Control (`/stream-control/obs`) _(my call)_, usable on a phone. Like the rest of Stream Control, the "streaming off" preference hides it from menus.

```
OBS · Streaming PC                        ● Connected
On air:  Race Cam

Transition: [ Fade ▾ ]   Duration: [ 300 ] ms

[ Race Cam ● ]  [ Pit Lane ]  [ Interview ]  [ Break ]
```

- Pressing a scene switches to it at once. Queue-then-go comes in spec 2.
- The highlighted scene always comes from OBS's reported state, never from the button press.
- With two or more of the user's clients offering OBS, a picker, remembered in the browser. Clients with OBS control off are not offered _(my call)_.

When it cannot switch, the page says why and what to do:

| Situation                        | Message                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------ |
| No registered client             | Install the desktop client and sign in                                         |
| Client offline                   | Your client is not connected                                                   |
| Client online but sends no state | Update the desktop client                                                      |
| `disabled`                       | Turn on OBS control in the client                                              |
| `connecting`, `unreachable`      | The client can't reach OBS: check it is running and its WebSocket server is on |
| `auth_failed`                    | OBS refused the password                                                       |
| `incompatible`                   | OBS is too old: needs obs-websocket 5                                          |

"Client online" means its camera presence (`iracing:client:presence:<clientId>`) exists.

## 5. Other changes

- `AGENTS.md`: OBS control is no longer on the removed list; add the contract.
- Release: **minor**. Everything is additive. An older client keeps working without OBS.
- A newer client on an older server of the same major cannot use the OBS channels. It says the server needs an update and carries on.

## 6. Testing

- `scripts/fake-obs.mjs`: a small obs-websocket 5 stand-in (password, scenes, transitions, events), so everything runs without OBS.
- Rust: the OBS connection against an in-process fake, covering wrong password, drop and reconnect, and switching.
- Server: outcomes, ownership (another user and an admin get nothing), and state expiry. A Redis test that one client's user cannot publish or subscribe on another's OBS channels.
- Web app: each row of the message table, and the highlight following state.
- By hand before release: real OBS on the same PC, on a second PC, and through a `wss://` proxy; and a remote client.

## Left to the builder

The Rust WebSocket or obs-websocket library, payload field names, backoff details, and page styling within the existing theme.

## Results and deviations

Run on Linux with `scripts/fake-obs.mjs`: a browser switched a scene through the server, Redis with the client's own user, and the client's connection and relay code, and the page followed OBS's report. The Tauri app itself was not run, so its Settings section is covered by component tests only.

Still to check by hand, on Windows with real OBS:

- the scene order matches OBS's list (the protocol's documentation does not state it);
- OBS on the same PC, on a second PC, through a `wss://` proxy, and from a remote client;
- the password is kept in Windows Credential Manager, and another account signing in removes it.

Deviations:

- There is no separate set of scene buttons: scenes are switched from the shots panel on Stream Control's Overview (`obs-shots.md`), so `obs:set` is gone. It shows only when a client has OBS control on, and its scene controls are disabled while OBS cannot be used. To know that while the client is away, the server remembers each client's setup (`contracts/obs.md`).
- After a refused password, saving the same one again does not retry: turn OBS control off and on.
