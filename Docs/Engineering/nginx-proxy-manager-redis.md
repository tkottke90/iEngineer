# Reaching Redis from outside the LAN with Nginx Proxy Manager

A racing PC publishes telemetry straight to Redis. On the LAN it can reach Redis directly. From anywhere else, it needs Redis behind the same public hostname as the app. This guide sets that up with Nginx Proxy Manager (NPM) and a DNS record that does not proxy traffic (DigitalOcean DNS, for example).

Design: `Docs/Specs/client-redis-credentials.md`. Contract: `Docs/Specs/contracts/redis-streams.md` (Who may connect).

## How it fits together

Redis speaks its own TCP protocol, not HTTP, so an NPM **proxy host** cannot carry it. An NPM **stream** forwards raw TCP and can end TLS with the certificate NPM already holds. The app and Redis share the hostname and use different ports:

```
https://iengineer.example.com          :443   NPM proxy host  ──▶  iEngineer server
rediss://iengineer.example.com:6380    :6380  NPM stream (TLS) ──▶  redis:6379
```

The person at the racing PC only enters `https://iengineer.example.com` and signs in. At sign-in the server hands the app the Redis address (`redis.clientUrl`) and a Redis user and password of its own, so nobody types a Redis address or password.

## Before you start

- **NPM v2.12.3 or later.** Earlier versions forward streams but cannot attach a certificate to them.
- **A working proxy host** for `iengineer.example.com` with a Let's Encrypt certificate, so the app is reachable over HTTPS.
- **A DNS A record** for `iengineer.example.com` pointing at your public IP. It must not go through a proxy. Cloudflare's orange cloud, for example, does not pass raw TCP. A DigitalOcean record needs no change: it covers every port.
- **The Redis compose service** from `infra/docker-compose.yml`, started through `infra/redis/start.sh`.

## 1. Add the stream

In NPM: **Hosts → Streams → Add Stream**.

| Field                     | Value                                                                      |
| ------------------------- | -------------------------------------------------------------------------- |
| Incoming Port             | `6380`                                                                     |
| Forward Host              | the Redis host's LAN IP, or `redis` if NPM shares a Docker network with it |
| Forward Port              | `6379`                                                                     |
| TCP Forwarding            | on                                                                         |
| UDP Forwarding            | off                                                                        |
| SSL tab → SSL Certificate | the existing `iengineer.example.com` certificate                           |

A certificate is not tied to a port, so the proxy host's certificate fits the stream. NPM renews it, and the stream picks up the renewal.

## 2. Publish the port on NPM's container

A stream listens inside NPM's container. Add the port to NPM's own compose file and recreate the container:

```yaml
services:
  npm:
    ports:
      - '80:80'
      - '443:443'
      - '81:81'
      - '6380:6380' # Redis over TLS
```

## 3. Forward the port on the router

Forward **TCP 6380** to the NPM host. **Never forward 6379.** It is plain text, and the server's own Redis user lives behind it.

## 4. Configure the server

In the iEngineer server's config:

```yaml
api:
  publicUrl: https://iengineer.example.com
redis:
  url: redis://redis:6379 # the server's own connection; stays internal
  clientUrl: rediss://iengineer.example.com:6380 # what racing PCs are given at sign-in
```

`clientUrl` holds no user or password; the server refuses one that does. Restart the server. A client signed in earlier picks up the new address when the app is next launched, or after signing out and back in.

## 5. Turn off the shared client user

`start.sh` creates a shared `iracing-client` user for the simulator and other development tools, but only while `REDIS_CLIENT_PASSWORD` is set. Racing PCs do not use it. Once port 6380 is reachable from the internet, remove `REDIS_CLIENT_PASSWORD` from the production `.env` and recreate the Redis container. Then only the server's user and the per-client users exist.

## Verify

From a machine outside your network:

```bash
openssl s_client -connect iengineer.example.com:6380 -servername iengineer.example.com </dev/null | grep -E 'subject=|Verify return code'
```

This should show your certificate and `Verify return code: 0 (ok)`.

Then sign in with the desktop app. In the app:

- **Connection tab:** the Telemetry line reads **● Connected** and `iengineer.example.com:6380 as client-…`;
- **Live view:** the Live view shows **Publisher: Publishing** once iRacing is running.

## Troubleshooting

| Symptom                                                                       | Likely cause                                                                                                                                                                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telemetry line: _The server has no Redis address for clients_                 | `redis.clientUrl` is unset, or the server was not restarted after setting it.                                                                                                                         |
| Telemetry **Disconnected**, `openssl` cannot connect                          | Port 6380 is not published on NPM's container or not forwarded by the router.                                                                                                                         |
| `openssl` connects but shows NPM's default certificate, or verification fails | The stream has no certificate selected, or NPM is older than v2.12.3.                                                                                                                                 |
| Works away from home, not on the home LAN                                     | The router does not loop the public address back to the LAN (NAT loopback) for 6380. Add a local DNS entry pointing `iengineer.example.com` at NPM's LAN IP, or enable loopback for that forward.     |
| Publisher keeps retrying with `WRONGPASS`                                     | The client was unregistered, or Redis lost its users and the server has not reconnected yet. Sign out and in again; the server also rebuilds the users each time its own Redis connection comes back. |
