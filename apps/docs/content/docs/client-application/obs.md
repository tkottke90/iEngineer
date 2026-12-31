---
title: Connect OBS
order: 4
---

The app can pass commands to OBS on this PC, so you can switch scenes from the web app. Only you can
see or control your OBS.

## In OBS

Open **Tools**, then **WebSocket Server Settings**. Enable the server and note the password. OBS 28
or newer is needed.

## In the app

[Sign in](/docs/client-application/account/) first. Then open **Settings**, **Connection**, and find
**OBS**.

{% shot "client-obs", "OBS connected", width=640 %}

1. Keep the address unless you changed OBS's port.
2. Enter the password and select **Save OBS settings**.
3. Turn on **Let me control OBS from the web app**.

The password is kept in Windows' credential store. **Forget password** removes it. If a different
account signs in on this PC, OBS control turns off and the password is deleted.

| The app says               | What to do                                              |
| -------------------------- | ------------------------------------------------------- |
| Can't reach OBS            | Start OBS and check its WebSocket server is on          |
| OBS refused the password   | Save the password from OBS again                        |
| This OBS is too old        | Update OBS                                              |
| The server needs an update | [Update the server](/docs/installation-setup/updating/) |
