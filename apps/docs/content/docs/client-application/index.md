---
title: Overview
section: Client Application
sectionOrder: 3
order: 1
---

The desktop app runs on the Windows PC you race on. It reads iRacing, sends the data to your server
and carries out the camera and OBS commands you allow. To get it, see
[Install the desktop app](/docs/installation-setup/desktop-app/).

{% shot "client-status", "The desktop app's Status page while driving", width=640 %}

## The window

- The **title bar** shows the version. Drag it to move the window. **Docs** opens the documentation
  for your version in your browser.
- **Status**, **Replay** and **Settings** switch pages.
- The three lights on the right show the state at a glance:

| Light       | Lit when                                     |
| ----------- | -------------------------------------------- |
| **iRacing** | The app is connected to iRacing              |
| **Hub**     | Data is reaching your server                 |
| **Camera**  | You allow the web app to control your camera |

## Is it working?

On the **Status** page, check the **Connection** panel:

| Line      | Working          | What it tells you                      |
| --------- | ---------------- | -------------------------------------- |
| Account   | Signed in as you | This PC belongs to your account        |
| Telemetry | Publishing       | Data is being sent                     |
| iRacing   | Connected        | iRacing is running                     |
| Redis     | Connected        | The server's data service is reachable |

**Telemetry** reads **Not signed in** until you sign in, and **Not sending** when you are signed in
but there is nowhere to send to.

The **Session** panel shows the track, session and car, with your lap, fuel and how far round the lap
you are. **Δ best lap** compares with your best lap. **Hub lag** is how far behind your server is in
processing your data. A dash means it has caught up.

If a line is wrong, see [Troubleshooting](/docs/client-application/troubleshooting/).
