---
title: Update to a new release
order: 6
---

The server and the desktop app share one version number. If their first number differs, for example
1.x and 2.x, the server refuses the app. Read the release notes before you update.

## Update the server

1. From the `iengineer` folder, back up the database. If you changed `POSTGRES_USER` or
   `POSTGRES_DB`, use yours.

```bash
docker compose exec -T postgres pg_dump -U iracing iracing_engineer > backup.sql
```

2. Download the new `iengineer-deploy` and `iengineer-server` files, as when you
   [installed](/docs/installation-setup/server/).
3. Load the new image:

```bash
docker load -i iengineer-server-X.Y.Z.tar.gz
```

4. Unpack the new kit **in an empty folder**. Unpacking it over your install replaces your config.
5. Copy its `docker-compose.yml` and `redis/start.sh` over yours. Compare its `config/config.yaml`
   with yours and add anything you want. Keep your own `.env`.
6. In your `.env`, set `IENGINEER_VERSION` to the new version.
7. Start it:

```bash
docker compose up -d
```

The server updates the database itself. Going back to an older version after that is not supported:
you would need your backup.

## Update the desktop app

When a newer release exists, an **Upgrade** button appears in the app's title bar. Press it to
install and restart. The app never updates itself.

{% shot "client-update", "An update in the title bar", width=640 %}

If the new version's first number differs from your server's, the button asks first. Update the
server before or straight after, or the app sends nothing.

{% shot "client-update-major", "The warning for a major update", width=640 %}
