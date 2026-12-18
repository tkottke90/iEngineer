# Setting up Authentik for desktop sign-in

The iEngineer desktop app signs in to Authentik through the system browser, then registers itself to that user on the iEngineer server. Running an iRacing session then links the user's iRacing account (design: `Docs/Specs/iracing-account-link.md`; contract: `Docs/Specs/contracts/desktop-identity.md`).

This needs:

- **a second provider and application in Authentik,** next to the web app's;
- **two values in the server config.**

The web app's provider stays as it is.

## Why a second provider

|                       | Web app provider (existing)         | Desktop provider (new)                 |
| --------------------- | ----------------------------------- | -------------------------------------- |
| Client type           | Confidential                        | **Public**                             |
| Proves who it is with | a client secret, kept on the server | PKCE, with no secret                   |
| Redirect URI          | `<api>/api/v1/auth/code`            | `http://127.0.0.1:<any port>/callback` |

Authentik sets the client type per provider:

- a desktop exe cannot keep a secret, because anyone with the file can extract it;
- the web provider must keep its own secret.

So each one gets its own provider.

## Before you start

- The **web app's sign-in works,** and you know its provider's **Subject mode** (see step 1).
- The racing PC's browser can reach Authentik.
- The racing PC can reach the iEngineer server at its public address (`api.publicUrl`).
- The iEngineer server can reach Authentik, to read the provider's configuration and keys.

## 1. Look up the web provider's subject mode

1. Go to **Applications → Providers**, open the web app's provider and choose **Edit**.
2. Under **Advanced protocol settings**, note the **Subject mode**. The default is _Based on the User's hashed ID_.

The desktop provider must use the **same** subject mode. The server matches a desktop sign-in to a web user by the token's `sub`, and a different mode gives a different `sub`. The app would then show _Sign in to the web app first_ for everyone.

## 2. Create the provider

Go to **Applications → Providers → Create**, choose **OAuth2/OpenID Provider**, and fill it in.

**Basic settings**

| Field              | Value                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Name               | `iEngineer Desktop`                                                                                                            |
| Authorization flow | the one the web provider uses, e.g. `default-provider-authorization-implicit-consent`, which signs in without a consent screen |

**Protocol settings**

| Field                 | Value                                                               | Why                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client type           | **Public**                                                          | the app has no secret; PKCE protects the exchange                                                                                                                                               |
| Client ID             | keep the generated value, and copy it for step 4                    |                                                                                                                                                                                                 |
| Redirect URIs/Origins | matching mode **Regex**, value `^http://127\.0\.0\.1:\d+/callback$` | the app listens on a random local port for each sign-in. On Authentik versions without a matching-mode selector, enter the same regex on its own line.                                          |
| Signing Key           | **a certificate**, e.g. `authentik Self-signed Certificate`         | the server checks tokens against the provider's published keys. With no signing key, Authentik signs with the client secret, which a public client does not have, and every registration fails. |

**Advanced protocol settings**

| Field                                                         | Value                                                                                          | Why                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Grant types (where your Authentik version offers the setting) | **`authorization_code`** and **`refresh_token`**                                               | the first sign-in exchanges a code (with PKCE); every launch and sign-out uses the refresh token. No others are used. |
| Scopes                                                        | `authentik default OAuth Mapping: OpenID 'openid'`, `… 'profile'` and **`… 'offline_access'`** | `offline_access` issues the refresh token that keeps the app signed in between launches                               |
| Subject mode                                                  | **the web provider's** (step 1)                                                                | the same user must get the same `sub`                                                                                 |
| Issuer mode                                                   | the default, _Each provider has a different issuer, based on the application slug_             | the server reads the issuer from config, so this is fine                                                              |
| Access token validity                                         | the default is fine                                                                            | the app uses an access token only at launch, sign-in and sign-out                                                     |
| Refresh token validity                                        | how long the app may go unopened before it asks to sign in again, e.g. `days=30`               | each launch exchanges the refresh token for a new one                                                                 |

Choose **Finish**.

## 3. Create the application

Go to **Applications → Applications → Create**.

| Field    | Value                        |
| -------- | ---------------------------- |
| Name     | `iEngineer Desktop`          |
| Slug     | `iengineer-desktop`          |
| Provider | `iEngineer Desktop` (step 2) |

If the web app's application has **policy, group or user bindings** limiting who may use it, add the same bindings here. Otherwise anyone who can sign in to Authentik can sign in to the desktop app; the server will still answer _Sign in to the web app first_ for a user it doesn't know.

## 4. Configure the iEngineer server

Open the new provider's page and copy two values:

- **OpenID Configuration Issuer**, e.g. `https://auth.example.com/application/o/iengineer-desktop/`;
- **Client ID**.

Add them to the server config's `auth` section, next to the web settings:

```yaml
auth:
  open_id_config: https://auth.example.com/application/o/iengineer/.well-known/openid-configuration # web, unchanged
  client: <web client id> # web, unchanged
  secret: ${OIDC_CLIENT_SECRET} # web, unchanged
  callbackUrl: https://iengineer.example.com/api/v1/auth/code # web, unchanged
  desktop:
    issuer: https://auth.example.com/application/o/iengineer-desktop/
    clientId: <desktop client id>
```

- `issuer` is the **desktop** application's issuer, not the web `open_id_config`.
- The desktop client ID is not secret; it ships with every sign-in request.
- **Restart the server.** It reads the config at startup.
- The server also needs `api.publicUrl` set to the address the desktop app will use.

## 5. Check it

1. **The provider publishes its keys.** Open `<issuer>.well-known/openid-configuration` in a browser. It should list a `jwks_uri`. Open that URL: `keys` should hold at least one key. An empty list means the provider has no signing key (step 2).
2. **The server offers desktop sign-in.** Open `<server>/api/v1/auth/desktop`. It should answer the issuer and client ID from step 4. A 404 with _Desktop sign-in is not configured_ means the config is missing, or the server was not restarted.
3. **The app signs in.**
   1. In the desktop app, open **Setup → Connection**.
   2. Enter the server's address, choose **Save**, then **Sign in**.
   3. The browser opens Authentik, then shows _Signed in. You can close this tab._
   4. The app reads _Signed in as <your name>_.
4. **The account links.**
   1. Join an iRacing session with the app running.
   2. In the web app, open the user menu. It shows `<iRacing name> · <customer id>`.

## Troubleshooting

| What you see                                                       | Cause                                                                                                                                                                    | Fix                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| App: _This server doesn't support desktop sign-in._                | `GET /api/v1/auth/desktop` answered 404: `auth.desktop` is missing, the server was not restarted, or it runs a build without desktop sign-in                             | step 4, then restart; check step 5.2                                                           |
| App: _Can't reach the server: …_                                   | the PC cannot reach the server address, or the server answered 5xx                                                                                                       | check the address and that the server is up; then **Retry**                                    |
| App: _Can't reach the server: The sign-in provider is unavailable_ | the server cannot read the provider's configuration or keys: the `issuer` is wrong, or the server cannot reach Authentik                                                 | compare `auth.desktop.issuer` with the provider's issuer; check the server can reach Authentik |
| Browser, on Authentik: a redirect URI error                        | the redirect regex is missing or wrong, or the matching mode is _Strict_                                                                                                 | step 2, Redirect URIs/Origins                                                                  |
| App: _Sign-in was refused (access_denied)_                         | the user declined, or the application's bindings deny this user                                                                                                          | step 3, bindings                                                                               |
| App: _Not signed in_, with _Sign in required_                      | the server refused the token. Usual causes: no signing key on the provider, `clientId` not the desktop provider's (wrong audience), or `issuer` not the one in the token | step 2, Signing Key; step 4 values; step 5.1                                                   |
| App: _Not signed in_, with _Sign in to the web app first_          | the token's `sub` matches no web user: the user never signed in to the web app, or the subject modes differ                                                              | sign in to the web app once; step 1                                                            |
| Signs in, but asks again at every launch                           | no refresh token: `offline_access` is not among the scopes                                                                                                               | step 2, Scopes                                                                                 |
| App: _Your sign-in has expired. Sign in again._                    | the refresh token expired (the app was unused longer than its validity) or was revoked                                                                                   | sign in again; raise Refresh token validity if it happens too often                            |
| App: _Sign-in timed out; try again_                                | the browser did not come back within 5 minutes                                                                                                                           | sign in again                                                                                  |
| Signed in, but no iRacing account appears                          | no **live** session has been seen from this PC since signing in (a `.ibt` replay never links), or the account is pending                                                 | join a live session; open the user menu, which may offer _Use this account_                    |
