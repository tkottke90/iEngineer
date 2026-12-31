---
title: Troubleshooting
order: 7
---

## Version mismatch

{% shot "client-version-mismatch", "The app and server on different major versions", width=640 %}

Nothing is sent while the first number of the two versions differs. Update whichever the banner
names. See [Update to a new release](/docs/installation-setup/updating/).

## Retrying

{% shot "client-retrying", "The app retrying its connection", width=640 %}

The app keeps trying by itself. **Last Redis error** says why it fails. Check that the PC can reach
the address shown. See [Let racing PCs connect](/docs/installation-setup/racing-pc-connection/).

## Other problems

| Problem                         | Check                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| iRacing shows Disconnected      | iRacing is running and you are in a session                                         |
| Telemetry says Not sending      | For a version mismatch, see above. Otherwise the server has no Redis address        |
| Not signed in                   | [Sign in](/docs/client-application/account/)                                        |
| The server has no Redis address | [Set `redis.clientUrl`](/docs/installation-setup/racing-pc-connection/)             |
| Camera commands do nothing      | [Camera control](/docs/client-application/camera/) is on, and you aren't in the car |

## The log

The app writes a log each day to this folder. Paste it into File Explorer's address bar:

```
%LOCALAPPDATA%\com.iracing.engineer\logs
```

Read it before you share it: it can name your server and account.

## The Debug tab

**Settings**, then **Debug**, shows what the app is reading from iRacing: the connection, session,
camera focus and every telemetry field, with a log. It is for diagnosing problems. Nothing there
needs changing in normal use.

{% shot "client-debug", "The Debug tab", width=640 %}
