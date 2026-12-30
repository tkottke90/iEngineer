---
title: Let racing PCs connect
order: 4
---

The desktop app sends data to Redis, part of the server's Compose file. You tell the server which
address to give out. **Until you do, the app signs in but sends nothing.**

Nobody types a Redis address or password on a racing PC. At sign-in the server gives each PC its own.

## On your home network

In `config/config.yaml`, set `redis.clientUrl` to the server machine's address on your network:

```yaml
redis:
  clientUrl: redis://192.168.1.20:6379
```

Keep the other lines under `redis:`. Then:

```bash
docker compose restart server
```

## Away from home

Redis on port 6379 is not encrypted. **Never forward it to the internet.** To race from elsewhere:

1. Put a proxy in front of Redis that forwards raw TCP and adds TLS, for example on port 6380. It is
   not an HTTP proxy. Use a certificate your PC trusts.
2. Forward only port 6380 on your router.
3. Give out the encrypted address:

```yaml
redis:
  clientUrl: rediss://iengineer.example.com:6380
```

The web app must also be reachable from there, over HTTPS. If your DNS provider proxies traffic, turn
that off for this name: such proxies don't pass raw TCP.

Nginx Proxy Manager users can follow the
[step-by-step guide](https://github.com/tkottke90/iEngineer/blob/main/Docs/Engineering/nginx-proxy-manager-redis.md).

## After a change

A PC that was already signed in picks up a new address the next time the app starts.
