---
title: Set up sign-in
order: 3
---

iEngineer signs people in through your OpenID Connect provider. You create **two** clients
(applications) in it: one for the web app and one for the desktop app. Screen and field names differ
between providers.

**Check the desktop requirements before you choose a provider.** Not every provider can meet them.
Authentik is the only one iEngineer is known to work with.

## The web client

| Requirement          | Value                                                           |
| -------------------- | --------------------------------------------------------------- |
| Client type          | Confidential, with a client secret                              |
| Flow                 | Authorization code                                              |
| Secret sent          | In the request body (`client_secret_post`)                      |
| Redirect URI         | `https://iengineer.example.com/api/v1/auth/code`                |
| After-logout address | `https://iengineer.example.com`, if your provider asks for one  |
| Scopes               | `openid profile email`, plus `offline_access` to stay signed in |
| User info endpoint   | Required. The name, email and groups are read from it           |

Use your own address in place of `iengineer.example.com`.

## The desktop client

| Requirement  | Value                                                                     |
| ------------ | ------------------------------------------------------------------------- |
| Client type  | **Public**, no secret, with PKCE                                          |
| Redirect URI | `http://127.0.0.1:<any port>/callback`. The port changes at every sign-in |
| Scopes       | `openid profile offline_access`, with a refresh token                     |
| Access token | **A signed JWT**, not an opaque token                                     |
| Audience     | The token's `aud` is the desktop client's ID                              |
| Subject      | The token's `sub` is **the same** as the web client gives the same person |
| Signing keys | Published by the provider (`jwks_uri`)                                    |

## Configure the server

In `config/config.yaml`:

```yaml
auth:
  open_id_config: https://auth.example.com/web-client/.well-known/openid-configuration
  client: your-web-client-id
  secret: your-web-client-secret
  callbackUrl: https://iengineer.example.com/api/v1/auth/code
  adminGroup: iengineer-admins
  desktop:
    issuer: https://auth.example.com/desktop-client/
    clientId: your-desktop-client-id
```

- Write the secret into the file. The release's Compose file does not pass it in from `.env`, so
  restrict who can read `config.yaml`.
- `open_id_config` is the web client's issuer or discovery address. `desktop.issuer` is the desktop
  client's issuer, which some providers make different.
- `adminGroup` is optional. Its members see every session and car. Your provider must send a `groups`
  claim for it, and for sharing overlays with a group.

Both your browser and the server must be able to reach the provider. Then:

```bash
docker compose restart server
```

## Check it

1. Open the web app and sign in. Your name shows at the top right.
2. Open `<your address>/api/v1/auth/desktop`. It answers with the desktop issuer and client ID.
3. After [installing the desktop app](/docs/installation-setup/desktop-app/), sign in from it.

## When it fails

| What you see                               | Likely cause                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| The web app comes back with `login=failed` | `api.trustProxy` is missing behind an HTTPS proxy, or the client ID or secret is wrong     |
| The provider rejects the redirect          | The redirect URI in the provider does not match `callbackUrl` exactly                      |
| `/api/v1/auth/desktop` says not configured | `auth.desktop` is missing, or the server was not restarted                                 |
| App: _Sign in to the web app first_        | You never signed in to the web app, or the two clients give different `sub` values         |
| App: _Sign in required_                    | The access token is not a JWT, is not signed with a published key, or has another audience |
| The app asks to sign in at every launch    | No refresh token: the desktop client is not allowed `offline_access`                       |
