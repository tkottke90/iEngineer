---
title: Overview
section: Installation & Setup
sectionOrder: 1
order: 1
---

iEngineer has two parts. You install both.

- **The server** runs in Docker on any machine that stays on. It serves the web app, records your
  sessions and serves your stream overlays.
- **The desktop app** runs on the Windows PC you race on. It reads iRacing and sends the data to the
  server.

## How it fits together

[![The racing PC runs iRacing, the desktop app and OBS. The server runs Redis, the iEngineer server and PostgreSQL. Browsers, the desktop app and the server all use a sign-in provider.](/img/hosting.svg)](/img/hosting.svg)

## What you need

- A machine with Docker and Docker Compose for the server.
- A sign-in provider that speaks OpenID Connect, such as Authentik. iEngineer has no accounts of its
  own, and **nothing works until sign-in is set up**.
- A Windows PC with iRacing.

## Do these in order

1. [Install the server](/docs/installation-setup/server/)
2. [Set up sign-in](/docs/installation-setup/sign-in/)
3. [Let racing PCs connect](/docs/installation-setup/racing-pc-connection/)
4. [Install the desktop app](/docs/installation-setup/desktop-app/)

Later, [update to a new release](/docs/installation-setup/updating/).
