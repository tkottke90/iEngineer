---
title: Install the desktop app
order: 5
---

The desktop app is for Windows. Install it on the PC you race on.

## Download it

Sign in to the web app on that PC, open your avatar menu and select **Get client**.

{% shot "get-client", "The Get client page", width=576 %}

Download either file and run it. Windows may warn that the publisher is unknown.

The page offers the version that matches your server. The server fetches the file from GitHub, so it
needs internet access. You can also download it from
[the releases page](https://github.com/tkottke90/iEngineer/releases).

## Sign in

1. Open the app and go to **Settings**, then **Connection**.
2. Enter your server's address under **Server URL**, such as `https://iengineer.example.com`.
3. Select **Save**, then **Sign in**. Your browser opens. Sign in there.

The app then shows **Signed in as** your name, and the **Telemetry** line reads **Connected**.

## Race

Start iRacing and join a session. The **Status** page shows that the app is publishing, and your session
appears in the web app. This also [links your iRacing account](/docs/user-preferences/iracing-account/).

## If it doesn't connect

| The app says                                  | What to do                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| _The server has no Redis address for clients_ | [Set `redis.clientUrl`](/docs/installation-setup/racing-pc-connection/) |
| **Disconnected** on the Telemetry line        | The PC can't reach the Redis address. Check the address and firewall    |
| _Version mismatch_                            | The app and server differ in major version. Update the older one        |
| Anything about signing in                     | [When sign-in fails](/docs/installation-setup/sign-in/)                 |

## Updates

When a newer version exists, an **Upgrade** button appears in the app's title bar. Nothing installs
until you press it. [Update the server](/docs/installation-setup/updating/) too.
