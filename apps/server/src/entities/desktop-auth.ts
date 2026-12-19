import type { RequestHandler, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import * as client from 'openid-client';
import { desktopAuthOf } from '../config.js';
import type { DesktopAuth } from '../types/config.js';
import { shownNameOf } from '../dto/users.dto.js';

// Every call that reaches the issuer goes through this object so tests can stub it: Sinon cannot replace ESM named
// exports.
export const desktopJwt = {
  discovery: client.discovery,
  createRemoteJWKSet,
  jwtVerify,
};

/** The issuer could not be discovered: the server's problem, not the caller's token. */
export class DesktopIssuerUnavailable extends Error {
  constructor(cause: unknown) {
    super(`The desktop issuer could not be discovered: ${String(cause)}`);
    this.name = 'DesktopIssuerUnavailable';
  }
}

interface IssuerKeys {
  issuer: string;
  jwks: JWTVerifyGetKey;
}

/**
 * Verifies the desktop client's access tokens (Docs/Specs/iracing-account-link.md §3): JWTs signed by the public
 * provider, checked against its JWKS with its issuer and the desktop client id as audience. The issuer is discovered on
 * first use and again after a failed discovery.
 */
export class DesktopTokenVerifier {
  #keys: Promise<IssuerKeys> | null = null;

  constructor(readonly desktop: DesktopAuth) {}

  /** Resolves to the token's `sub`. */
  async verify(token: string): Promise<string> {
    const { issuer, jwks } = await this.keys();
    const { payload } = await desktopJwt.jwtVerify(token, jwks, {
      issuer,
      audience: this.desktop.clientId,
    });
    if (typeof payload.sub !== 'string' || payload.sub === '') throw new TokenWithoutSubject();
    return payload.sub;
  }

  private keys(): Promise<IssuerKeys> {
    this.#keys ??= this.discover().catch((err: unknown) => {
      this.#keys = null;
      throw new DesktopIssuerUnavailable(err);
    });
    return this.#keys;
  }

  private async discover(): Promise<IssuerKeys> {
    const url = new URL(this.desktop.issuer);
    const options: client.DiscoveryRequestOptions =
      url.protocol === 'http:' ? { execute: [client.allowInsecureRequests] } : {};
    const config = await desktopJwt.discovery(
      url,
      this.desktop.clientId,
      undefined,
      undefined,
      options,
    );
    const metadata = config.serverMetadata();
    if (!metadata.jwks_uri) throw new Error('the issuer publishes no jwks_uri');
    return {
      issuer: metadata.issuer,
      jwks: desktopJwt.createRemoteJWKSet(new URL(metadata.jwks_uri)),
    };
  }
}

class TokenWithoutSubject extends Error {
  readonly code = 'ERR_JWT_CLAIM_VALIDATION_FAILED';
}

/** A jose verdict on the token itself (bad signature, expired, wrong audience…), as opposed to a fetch failure. */
function isTokenRejection(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.startsWith('ERR_J') && code !== 'ERR_JWKS_TIMEOUT';
}

let cached: DesktopTokenVerifier | null = null;

/** One verifier per desktop config, so the JWKS is fetched once and reused. */
export function verifierFor(desktop: DesktopAuth): Pick<DesktopTokenVerifier, 'verify'> {
  if (
    !cached ||
    cached.desktop.issuer !== desktop.issuer ||
    cached.desktop.clientId !== desktop.clientId
  ) {
    cached = new DesktopTokenVerifier(desktop);
  }
  return cached;
}

export interface DesktopUser {
  id: number;
  displayName: string;
}

/** The user `requireDesktopUser` found; only set behind it. */
export function desktopUserOf(res: Response): DesktopUser {
  return res.locals.desktopUser as DesktopUser;
}

export interface RequireDesktopUserDeps {
  verifierFor: (desktop: DesktopAuth) => Pick<DesktopTokenVerifier, 'verify'>;
}

/**
 * Lets the request through only with a valid desktop access token for a known user (`desktopUserOf(res)`). Separate
 * from the cookie strategy: a desktop token cannot open the web app, and a web cookie cannot register a client. It only
 * looks users up, never creates them or writes their groups; the web sign-in stays the one writer.
 */
export function createRequireDesktopUser(
  deps: RequireDesktopUserDeps = { verifierFor },
): RequestHandler {
  return async (req, res, next) => {
    const desktop = desktopAuthOf(req.app.config);
    if (!desktop) {
      res.status(404).json({ message: 'Desktop sign-in is not configured' });
      return;
    }

    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    if (!match) {
      res.status(401).json({ message: 'Sign in required' });
      return;
    }

    let sub: string;
    try {
      sub = await deps.verifierFor(desktop).verify(match[1]);
    } catch (err) {
      if (isTokenRejection(err)) {
        res.status(401).json({ message: 'Sign in required' });
        return;
      }
      req.app.logger.warn('A desktop token could not be checked', { error: String(err) });
      res.status(503).json({ message: 'The sign-in provider is unavailable' });
      return;
    }

    const user = await req.app.dao.users.findBySub(sub);
    if (!user) {
      res.status(403).json({ message: 'Sign in to the web app first' });
      return;
    }

    res.locals.desktopUser = { id: user.id, displayName: shownNameOf(user) } satisfies DesktopUser;
    next();
  };
}

export const requireDesktopUser = createRequireDesktopUser();
