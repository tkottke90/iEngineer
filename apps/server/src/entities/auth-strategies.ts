import { randomBytes } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cookieSession from 'cookie-session';
import { Application, CookieOptions, Request, RequestHandler, Response } from 'express';
import * as client from 'openid-client';
import {
  type AuthenticateOptions,
  Strategy as OidcStrategy,
  type VerifyFunctionWithRequest,
} from 'openid-client/passport';
import passport from 'passport';
import { Strategy as CookieStrategy } from 'passport-cookie';
import { WebUseTracker } from './mcp/web-use.js';
import type { UserDao } from '../dao/users.dao.js';
import { displayNameOf, toUserDTO, UserClaimsSchema, type UserDTO } from '../dto/users.dto.js';
import { postLogoutUrlFor } from '../config.js';
import { AuthConfigSchema } from '../types/config.js';
import type { SocketAuthenticator } from './websocket-server.js';

// The auth handlers authenticate against these names; openid-client would otherwise name its strategy after the issuer host.
export const OIDC_STRATEGY_NAME = 'openidconnect';
export const COOKIE_STRATEGY_NAME = 'cookie';

const ACCESS_TOKEN_COOKIE = 'iengineer_auth';
const REFRESH_TOKEN_COOKIE = 'iengineer_auth_refresh';
const LOGIN_STATE_COOKIE = 'iengineer_oidc_login';

// The access token cookie expires this long before the token, so a request never carries a token that lapses on its
// way to the provider.
const ACCESS_TOKEN_EXPIRY_MARGIN_S = 30;
const REFRESH_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_STATE_MAX_AGE_MS = 10 * 60 * 1000;
// How long a finished refresh is reused for requests still carrying the old refresh token (see createSessionRefresher).
const REFRESH_REUSE_WINDOW_MS = 30 * 1000;

const BASE_SCOPE = 'openid profile email';

type Logger = Application['logger'];
type VerifiedCallback = (error: unknown, user?: UserDTO | false) => void;
/** Runs once a login has loaded its user (Docs/Specs/overlay-ownership.md: claiming unowned overlays). */
export type SignInHook = (user: UserDTO) => Promise<void>;
/** Exchanges the request's refresh token cookie for new tokens; resolves to the new access token, or false if there is no session. */
export type SessionRefresher = (req: Request) => Promise<string | false>;

// Every call that reaches the provider goes through this object so tests can stub it: Sinon cannot replace ESM named
// exports.
export const oidc = {
  discovery: client.discovery,
  fetchUserInfo: client.fetchUserInfo,
  refreshTokenGrant: client.refreshTokenGrant,
  tokenRevocation: client.tokenRevocation,
};

export interface ActiveAuth {
  oidcConfig: client.Configuration;
  cookieOptions: CookieOptions;
  postLogoutRedirectUrl: string;
  logger: Logger;
}

// Set by setupAuth once discovery succeeds; undefined while authentication is not configured.
let activeAuth: ActiveAuth | undefined;

/** False while authentication is not configured: no strategy is registered, so nothing can identify a user. */
export function isAuthConfigured(): boolean {
  return activeAuth !== undefined;
}

export async function setupAuth(app: Application) {
  const config = app.config.getSection('auth', AuthConfigSchema);
  const logger = app.logger.createChildLogger('Auth');

  if (!config.open_id_config) {
    const { secret: _secret, ...rest } = config;

    logger.warn('No Authentication Setup - Check config file [auth.open_id_config]', {
      config: rest,
    });

    return;
  }

  if (!config.client) {
    throw new Error(
      'Authentication misconfigured - [auth.client] is required when [auth.open_id_config] is set',
    );
  }

  // A URL containing /.well-known/ is fetched as-is; otherwise it is treated as the issuer and the discovery path is appended.
  const discoveryUrl = new URL(config.open_id_config);
  const options: client.DiscoveryRequestOptions = {};

  if (discoveryUrl.protocol === 'http:') {
    logger.warn('OIDC provider is served over plain HTTP; only use this on a trusted network', {
      url: discoveryUrl.href,
    });
    options.execute = [client.allowInsecureRequests];
  }

  logger.debug('Loading OIDC configuration', { url: discoveryUrl.href });
  const oidcConfig = await oidc.discovery(
    discoveryUrl,
    config.client,
    config.secret,
    undefined,
    options,
  );

  const cookieOptions = cookieOptionsFor(config.callbackUrl);

  app.use(cookieParser());
  // openid-client keeps the PKCE verifier and state in req.session between the redirect and the callback. A per-process
  // key is enough for that short handshake: a restart only fails the logins in flight.
  app.use(
    cookieSession({
      name: LOGIN_STATE_COOKIE,
      keys: [randomBytes(32).toString('hex')],
      maxAge: LOGIN_STATE_MAX_AGE_MS,
      httpOnly: cookieOptions.httpOnly,
      sameSite: cookieOptions.sameSite,
      secure: cookieOptions.secure,
    }),
  );

  const refreshSession = createSessionRefresher(oidcConfig, cookieOptions);
  const webUse = new WebUseTracker(
    (userId, at) => app.dao.users.noteWebUse(userId, at),
    app.logger,
  );

  app.use(createRefreshMiddleware(refreshSession, app.logger));
  app.use(passport.initialize());

  // Overlays attach after auth; the closure reads them at sign-in. Claiming gives what nobody owns to this user.
  const onSignIn: SignInHook = async (user) => {
    await app.overlays?.claimFor(user);
  };
  setupOidcStrategy(
    oidcConfig,
    config.callbackUrl,
    cookieOptions,
    app.dao.users,
    app.logger,
    onSignIn,
  );
  // Each request's user refreshes the overlay cache's groups snapshot, which OBS URL checks read.
  setupCookieStrategy(
    oidcConfig,
    cookieOptions,
    refreshSession,
    app.dao.users,
    app.logger,
    (user) => {
      app.overlays?.noteUser(user);
      void webUse.note(user.id);
    },
  );

  activeAuth = {
    oidcConfig,
    cookieOptions,
    postLogoutRedirectUrl: postLogoutUrlFor(app.config),
    logger: app.logger,
  };

  logger.debug('Auth Setup Complete', { issuer: oidcConfig.serverMetadata().issuer });
}

/**
 * Ends the request's session: clears the token cookies, revokes the refresh token at the provider when it supports
 * revocation, and resolves to the URL the browser should go to next. That is the provider's end-session endpoint when
 * it has one, so its login session ends too and the next login asks for credentials again.
 */
export function endSession(req: Request, res: Response): Promise<string> {
  return endSessionFor(activeAuth, req, res);
}

/** endSession against the given auth setup; undefined means authentication is not configured. */
export async function endSessionFor(
  auth: ActiveAuth | undefined,
  req: Request,
  res: Response,
): Promise<string> {
  if (!auth) return '/';

  const { oidcConfig, cookieOptions, postLogoutRedirectUrl, logger } = auth;
  const metadata = oidcConfig.serverMetadata();
  const refreshToken: string | undefined = req.cookies?.[REFRESH_TOKEN_COOKIE];

  clearTokenCookies(res, cookieOptions);

  if (refreshToken && metadata.revocation_endpoint) {
    try {
      await oidc.tokenRevocation(oidcConfig, refreshToken, { token_type_hint: 'refresh_token' });
    } catch (err) {
      // The cookies are already cleared, so the browser is logged out either way; the token just lives until it expires.
      logger.warn('Failed to revoke the refresh token at the OIDC provider', { error: err });
    }
  }

  if (!metadata.end_session_endpoint) return postLogoutRedirectUrl;

  return client.buildEndSessionUrl(oidcConfig, { post_logout_redirect_uri: postLogoutRedirectUrl })
    .href;
}

/**
 * Always sends a `state`. openid-client omits it when the provider supports PKCE, but Authentik then returns an empty
 * `state=` on the callback, which openid-client rejects as unexpected. With a state sent, the strategy stores it in the
 * login session and checks that the callback echoes it.
 */
export class StatefulOidcStrategy extends OidcStrategy {
  override authorizationRequestParams<TOptions extends AuthenticateOptions>(
    req: Request,
    options: TOptions,
  ) {
    const params = new URLSearchParams(super.authorizationRequestParams(req, options));
    params.set('state', client.randomState());

    return params;
  }
}

function setupOidcStrategy(
  oidcConfig: client.Configuration,
  callbackUrl: string,
  cookieOptions: CookieOptions,
  users: UserDao,
  logger: Logger,
  onSignIn: SignInHook,
) {
  passport.use(
    new StatefulOidcStrategy(
      {
        name: OIDC_STRATEGY_NAME,
        config: oidcConfig,
        callbackURL: callbackUrl,
        scope: scopeFor(oidcConfig),
        passReqToCallback: true,
      },
      createOidcVerify(cookieOptions, users, logger, onSignIn),
    ),
  );
}

function setupCookieStrategy(
  oidcConfig: client.Configuration,
  cookieOptions: CookieOptions,
  refreshSession: SessionRefresher,
  users: UserDao,
  logger: Logger,
  onUser: (user: UserDTO) => void,
) {
  passport.use(
    COOKIE_STRATEGY_NAME,
    new CookieStrategy(
      { cookieName: ACCESS_TOKEN_COOKIE, passReqToCallback: true },
      createCookieVerify(oidcConfig, cookieOptions, refreshSession, users, logger, onUser),
    ),
  );
}

/** The scope to request: most providers only issue a refresh token when offline_access is requested. */
export function scopeFor(oidcConfig: client.Configuration): string {
  return oidcConfig.serverMetadata().scopes_supported?.includes('offline_access')
    ? `${BASE_SCOPE} offline_access`
    : BASE_SCOPE;
}

/** Cookie options for the token cookies; they are only marked secure when the app is served over HTTPS. */
export function cookieOptionsFor(callbackUrl: string): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: new URL(callbackUrl).protocol === 'https:',
    path: '/',
  };
}

/**
 * Refreshes an expired session ahead of the cookie strategy. The browser drops the access token cookie when the token
 * expires, and passport-cookie rejects a request without the cookie before its verify runs.
 */
export function createRefreshMiddleware(
  refreshSession: SessionRefresher,
  logger: Logger,
): RequestHandler {
  return async (req, _res, next) => {
    if (req.cookies[ACCESS_TOKEN_COOKIE] || !req.cookies[REFRESH_TOKEN_COOKIE]) return next();

    try {
      await refreshSession(req);
      next();
    } catch (err) {
      logger.error('Failed to refresh the session with the OIDC provider', { error: err });
      next(err);
    }
  };
}

/** The OIDC strategy's verify: runs on the login callback, once the provider has returned tokens. */
export function createOidcVerify(
  cookieOptions: CookieOptions,
  users: UserDao,
  logger: Logger,
  onSignIn: SignInHook = async () => {},
): VerifyFunctionWithRequest {
  return async (req, tokens, verified) => {
    // claims() is undefined only when the token response carried no ID token, which the `openid` scope prevents.
    const idToken = tokens.claims();

    if (!idToken) {
      return verified(new Error('Token response did not include an ID token'));
    }

    if (!tokens.refresh_token) {
      logger.warn(
        'OIDC provider did not issue a refresh token; the session ends when the access token expires',
        {
          sub: idToken.sub,
        },
      );
    }

    try {
      const user = await loadUser(users, idToken);

      // A failed hook never fails the login: claiming can happen at the next sign-in.
      await onSignIn(user).catch((err: unknown) =>
        logger.warn('Sign-in hook failed', { error: String(err), sub: idToken.sub }),
      );

      // Written only once the user is loaded, so a failed login leaves no session behind.
      writeTokenCookies(req.res!, tokens, cookieOptions);
      verified(null, user);
    } catch (err) {
      logger.error('Failed to load the user for a login', { error: err, sub: idToken.sub });
      verified(err instanceof Error ? err : new Error('Failed to load the user', { cause: err }));
    }
  };
}

/** The cookie strategy's verify: resolves the user for a request that carries an access token cookie. */
export function createCookieVerify(
  oidcConfig: client.Configuration,
  cookieOptions: CookieOptions,
  refreshSession: SessionRefresher,
  users: UserDao,
  logger: Logger,
  onUser: (user: UserDTO) => void = () => {},
) {
  async function resolveUser(
    req: Request,
    accessToken: string,
  ): Promise<client.UserInfoResponse | false> {
    try {
      return await oidc.fetchUserInfo(oidcConfig, accessToken, client.skipSubjectCheck);
    } catch (err) {
      if (rejectionStatus(err) !== 401) throw err;
    }

    // The cookie expires before the token, so reaching here means the provider revoked or expired it early.
    const refreshedToken = await refreshSession(req);

    if (!refreshedToken) return false;

    return oidc.fetchUserInfo(oidcConfig, refreshedToken, client.skipSubjectCheck);
  }

  return async (req: Request, accessToken: string, done: VerifiedCallback) => {
    try {
      const userInfo = await resolveUser(req, accessToken);

      if (!userInfo) {
        clearTokenCookies(req.res!, cookieOptions);
        return done(null, false);
      }

      // Also creates the user here, not only at login: a session that predates the user's record is still valid.
      const user = await loadUser(users, userInfo);
      onUser(user);
      done(null, user);
    } catch (err) {
      logger.error('Failed to resolve the session', { error: err });
      done(err);
    }
  };
}

export function createSessionRefresher(
  oidcConfig: client.Configuration,
  cookieOptions: CookieOptions,
): SessionRefresher {
  // A page load after the access token expires sends several requests with the same refresh token. Providers that
  // rotate refresh tokens treat a second use as theft and revoke the session, so concurrent requests, and requests that
  // arrive before the browser has stored the new cookie, share one grant per refresh token.
  const grants = new Map<string, Promise<client.TokenEndpointResponse | false>>();

  function grant(refreshToken: string) {
    const existing = grants.get(refreshToken);

    if (existing) return existing;

    const pending = oidc.refreshTokenGrant(oidcConfig, refreshToken).then(
      (tokens): client.TokenEndpointResponse | false => tokens,
      (err: unknown): false => {
        const status = rejectionStatus(err);

        if (status !== undefined && status >= 400 && status < 500) return false;
        throw err;
      },
    );

    grants.set(refreshToken, pending);
    pending.then(
      () => setTimeout(() => grants.delete(refreshToken), REFRESH_REUSE_WINDOW_MS).unref(),
      () => grants.delete(refreshToken),
    );

    return pending;
  }

  return async (req) => {
    const refreshToken: string | undefined = req.cookies?.[REFRESH_TOKEN_COOKIE];

    if (!refreshToken) return false;

    const tokens = await grant(refreshToken);

    if (!tokens) {
      clearTokenCookies(req.res!, cookieOptions);
      return false;
    }

    writeTokenCookies(req.res!, tokens, cookieOptions);
    // Strategies later in this request read the token from req.cookies, not from the Set-Cookie just written.
    req.cookies[ACCESS_TOKEN_COOKIE] = tokens.access_token;

    return tokens.access_token;
  };
}

export function writeTokenCookies(
  res: Response,
  tokens: client.TokenEndpointResponse,
  cookieOptions: CookieOptions,
) {
  // Without expires_in the token's lifetime is unknown: a browser-session cookie, with the 401 path as the fallback.
  const accessOptions: CookieOptions =
    tokens.expires_in === undefined
      ? cookieOptions
      : {
          ...cookieOptions,
          maxAge:
            (tokens.expires_in - Math.min(ACCESS_TOKEN_EXPIRY_MARGIN_S, tokens.expires_in / 2)) *
            1000,
        };

  res.cookie(ACCESS_TOKEN_COOKIE, tokens.access_token, accessOptions);

  // A refresh response may omit refresh_token when the provider does not rotate it; the existing cookie stays valid.
  if (tokens.refresh_token) {
    res.cookie(REFRESH_TOKEN_COOKIE, tokens.refresh_token, {
      ...cookieOptions,
      maxAge: REFRESH_TOKEN_MAX_AGE_MS,
    });
  }
}

export function clearTokenCookies(res: Response, cookieOptions: CookieOptions) {
  res.clearCookie(ACCESS_TOKEN_COOKIE, cookieOptions);
  res.clearCookie(REFRESH_TOKEN_COOKIE, cookieOptions);
}

/**
 * Validates the provider's claims and joins them with the user's record, creating the record on first sight. The
 * record keeps the subject, an initial display name, and a snapshot of the groups: OBS loads overlay URLs without a
 * token, so the server checks a viewer group against the groups seen last (Docs/Specs/overlay-public-urls.md). The
 * snapshot is written only when the groups changed. Every other claim is read fresh from the provider each time.
 */
export async function loadUser(users: UserDao, rawClaims: unknown): Promise<UserDTO> {
  const claims = UserClaimsSchema.parse(rawClaims);
  let user = await users.findOrCreateBySub(claims.sub, displayNameOf(claims) ?? '');

  if (!sameGroups(user.groups, claims.groups))
    user = (await users.setGroups(user.id, claims.groups)) ?? user;

  return toUserDTO(user, claims);
}

/** The same groups, in any order. */
export function sameGroups(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((g) => set.has(g));
}

/**
 * Resolves the user behind a WebSocket upgrade from its access token cookie, or undefined when there is no valid
 * session or auth is not configured. An upgrade cannot set cookies, so an expired token is not refreshed here: the
 * browser's next HTTP request refreshes it, and a reconnect picks the new one up.
 */
export function createSocketAuthenticator(users: UserDao): SocketAuthenticator {
  return async (req) => {
    const auth = activeAuth;
    const accessToken = readCookie(req.headers.cookie, ACCESS_TOKEN_COOKIE);

    if (!auth || !accessToken) return undefined;

    try {
      return await loadUser(
        users,
        await oidc.fetchUserInfo(auth.oidcConfig, accessToken, client.skipSubjectCheck),
      );
    } catch (err) {
      if (rejectionStatus(err) === 401) return undefined;
      throw err;
    }
  };
}

/** One cookie's value from a raw Cookie header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const pair of header?.split(';') ?? []) {
    const eq = pair.indexOf('=');
    if (eq === -1 || pair.slice(0, eq).trim() !== name) continue;

    try {
      return decodeURIComponent(pair.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/** HTTP status of a provider response that rejected a request, if the error carries one. */
export function rejectionStatus(err: unknown): number | undefined {
  if (
    err instanceof client.WWWAuthenticateChallengeError ||
    err instanceof client.ResponseBodyError
  ) {
    return err.status;
  }

  if (err instanceof Error && err.cause instanceof globalThis.Response) {
    return err.cause.status;
  }

  return undefined;
}

export default setupAuth;
