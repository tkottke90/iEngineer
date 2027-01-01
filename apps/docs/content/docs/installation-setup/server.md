---
title: Install the server
order: 2
---

## Download the release

From the [latest release](https://github.com/tkottke90/iEngineer/releases/latest), download two files.
`X.Y.Z` is the version number.

- `iengineer-deploy-X.Y.Z.tar.gz`: the Compose file and settings.
- `iengineer-server-X.Y.Z.tar.gz`: the server image.

On the server machine, unpack the first and load the second:

```bash
tar -xzf iengineer-deploy-X.Y.Z.tar.gz
```

```bash
docker load -i iengineer-server-X.Y.Z.tar.gz
```

```bash
cd iengineer && cp .env.example .env
```

Run every `docker compose` command from this `iengineer` folder.

## Set the passwords and image

Edit `.env`:

| Setting                 | Set it to                                                              |
| ----------------------- | ---------------------------------------------------------------------- |
| `IENGINEER_IMAGE`       | `iengineer-server`, the name of the image you loaded                   |
| `REDIS_SERVER_PASSWORD` | A new password with no spaces, for example from `openssl rand -hex 24` |
| `POSTGRES_PASSWORD`     | Another new password                                                   |
| `PORT`                  | The port for the web app, `3000` unless it is taken                    |

**Change both passwords before the first start.** The ones in the file are public. PostgreSQL keeps
the password it was first started with, so changing it later in `.env` alone breaks the server.

Redis (port 6379) and PostgreSQL (port 5432) listen on every network interface of the machine. Block
them at the firewall from anything that doesn't need them, and **never forward them to the internet**.

## Edit the config

The server's settings are in `config/config.yaml`. These matter now:

| Setting           | What to do                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `api.publicUrl`   | The address people use, such as `https://iengineer.example.com`                                       |
| `api.trustProxy`  | Set to `1` if a reverse proxy serves HTTPS in front of the server. The proxy must pass WebSockets on. |
| `auth`            | See [Set up sign-in](/docs/installation-setup/sign-in/)                                               |
| `redis.clientUrl` | See [Let racing PCs connect](/docs/installation-setup/racing-pc-connection/)                          |

**Version 1.6.0 and earlier only:** in `config/config.yaml`, put a `#` in front of the line that
reads `discord:`. Without it the server restarts over and over, logging
`[discord]: Invalid input: expected object, received null`.

## Start it

```bash
docker compose up -d
```

The server creates its database tables itself. After about half a minute, check it:

```bash
curl http://localhost:3000/api/health
```

The answer starts with `{"status":"ok"`. The web app is at your address, but you can't use it until
sign-in is set up.

If it isn't healthy, `docker compose ps` shows which part is failing and this shows why:

```bash
docker compose logs server
```

After any change to `config/config.yaml`:

```bash
docker compose restart server
```

After a change to `.env`, use `docker compose up -d` instead.

## Turn on Discord bots (optional)

In `config/config.yaml`, uncomment both `discord:` and `secretKey:`. In `.env`, add
`DISCORD_SECRET_KEY=` followed by the output of `openssl rand -base64 32`. Then run
`docker compose up -d`. Each user then [connects a bot](/docs/user-preferences/discord-bot/).

For [turn alerts](/docs/scheduler/turn-alerts/) to ping drivers, members also connect their Discord
accounts. In the [developer portal](https://discord.com/developers/applications), create an
application (a bot you already have will do), and under **OAuth2** add the redirect
`https://<your address>/api/v1/discord/link/callback`, using your `api.publicUrl`. Uncomment
`oauth:`, `clientId:` and `clientSecret:` in `config/config.yaml`, set `DISCORD_CLIENT_ID` and
`DISCORD_CLIENT_SECRET` in `.env` from the same page of the portal, and run `docker compose up -d`.
