import { expect } from 'chai';
import { Router, type RequestHandler } from 'express';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type CryptoKey,
  type JWK,
} from 'jose';
import { assert, restore, stub, type SinonStub } from 'sinon';
import { TestTypes } from '../../test/helpers/test-types.js';
import { callRouter } from '../../test/helpers/router-harness.js';
import { AuthConfigSchema } from '../types/config.js';
import {
  createRequireDesktopUser,
  DesktopIssuerUnavailable,
  DesktopTokenVerifier,
  desktopJwt,
  desktopUserOf,
} from './desktop-auth.js';

const ISSUER = 'https://auth.example/application/o/iengineer-desktop/';
const CLIENT_ID = 'iengineer-desktop';
const DESKTOP = { issuer: ISSUER, clientId: CLIENT_ID };

let signingKey: CryptoKey;
let otherKey: CryptoKey;
let publicJwk: JWK;

before(async () => {
  const pair = await generateKeyPair('RS256');
  signingKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' };
  otherKey = (await generateKeyPair('RS256')).privateKey;
});

/** A token as the provider would sign it; `over` changes its claims. */
function token(
  over: { sub?: string; aud?: string; iss?: string; exp?: string | number; key?: CryptoKey } = {},
) {
  const jwt = new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt();
  if (over.sub !== '') jwt.setSubject(over.sub ?? 'sub-jane');
  return jwt
    .setAudience(over.aud ?? CLIENT_ID)
    .setIssuer(over.iss ?? ISSUER)
    .setExpirationTime(over.exp ?? '5m')
    .sign(over.key ?? signingKey);
}

// Contract: jose 6.3.1 (jwtVerify error codes), openid-client 6.9.1 (`discovery` → `serverMetadata()`).
describe('DesktopTokenVerifier', () => {
  let discovery: SinonStub;

  beforeEach(() => {
    discovery = stub(desktopJwt, 'discovery').resolves({
      serverMetadata: () => ({
        issuer: ISSUER,
        jwks_uri: 'https://auth.example/application/o/iengineer-desktop/jwks/',
      }),
    } as never);
    stub(desktopJwt, 'createRemoteJWKSet').callsFake(
      () => createLocalJWKSet({ keys: [publicJwk] }) as never,
    );
  });

  afterEach(() => restore());

  it(`should answer the subject of a valid token ${TestTypes.EXTERNAL}`, async () => {
    expect(await new DesktopTokenVerifier(DESKTOP).verify(await token())).to.equal('sub-jane');
  });

  it(`should discover the issuer once for many tokens ${TestTypes.EXTERNAL}`, async () => {
    const verifier = new DesktopTokenVerifier(DESKTOP);
    await verifier.verify(await token());
    await verifier.verify(await token());
    assert.calledOnce(discovery);
    expect((discovery.firstCall.args[0] as URL).href).to.equal(ISSUER);
    expect(discovery.firstCall.args[1]).to.equal(CLIENT_ID);
  });

  const rejections: [string, () => Promise<string>, string][] = [
    ['another audience', () => token({ aud: 'iengineer-web' }), 'ERR_JWT_CLAIM_VALIDATION_FAILED'],
    [
      'another issuer',
      () => token({ iss: 'https://evil.example/' }),
      'ERR_JWT_CLAIM_VALIDATION_FAILED',
    ],
    [
      'an expired token',
      () => token({ exp: Math.floor(Date.now() / 1000) - 60 }),
      'ERR_JWT_EXPIRED',
    ],
    [
      'a signature by another key',
      () => token({ key: otherKey }),
      'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
    ],
    ['no subject', () => token({ sub: '' }), 'ERR_JWT_CLAIM_VALIDATION_FAILED'],
  ];
  for (const [what, make, code] of rejections) {
    it(`should refuse ${what} with ${code} ${TestTypes.EXTERNAL}`, async () => {
      const err = await new DesktopTokenVerifier(DESKTOP)
        .verify(await make())
        .catch((e: unknown) => e);
      expect((err as { code?: string }).code).to.equal(code);
    });
  }

  it(`should refuse something that is not a JWT ${TestTypes.EXTERNAL}`, async () => {
    const err = await new DesktopTokenVerifier(DESKTOP)
      .verify('not-a-jwt')
      .catch((e: unknown) => e);
    expect((err as { code?: string }).code).to.match(/^ERR_J/);
  });

  it(`should report a failed discovery as the issuer being unavailable ${TestTypes.EXTERNAL}`, async () => {
    discovery.rejects(new Error('ECONNREFUSED'));
    const err = await new DesktopTokenVerifier(DESKTOP)
      .verify(await token())
      .catch((e: unknown) => e);
    expect(err).to.be.instanceOf(DesktopIssuerUnavailable);
  });

  it(`should discover again after a failed discovery ${TestTypes.EXTERNAL}`, async () => {
    const verifier = new DesktopTokenVerifier(DESKTOP);
    const metadata = {
      serverMetadata: () => ({ issuer: ISSUER, jwks_uri: 'https://auth.example/jwks/' }),
    };
    discovery
      .onFirstCall()
      .rejects(new Error('ECONNREFUSED'))
      .onSecondCall()
      .resolves(metadata as never);
    await verifier.verify(await token()).catch(() => undefined);
    expect(await verifier.verify(await token())).to.equal('sub-jane');
    assert.calledTwice(discovery);
  });

  it(`should report an issuer without a JWKS as unavailable ${TestTypes.EXTERNAL}`, async () => {
    discovery.resolves({ serverMetadata: () => ({ issuer: ISSUER }) } as never);
    const err = await new DesktopTokenVerifier(DESKTOP)
      .verify(await token())
      .catch((e: unknown) => e);
    expect(err).to.be.instanceOf(DesktopIssuerUnavailable);
  });
});

describe('requireDesktopUser', () => {
  let verify: SinonStub;
  let findBySub: SinonStub;

  beforeEach(() => {
    verify = stub().resolves('sub-jane');
    findBySub = stub().resolves({ id: 7, displayName: 'Jane Doe', sub: 'sub-jane' });
  });

  afterEach(() => restore());

  function appWith(desktop: typeof DESKTOP | null = DESKTOP) {
    return {
      config: {
        getSection: () =>
          AuthConfigSchema.parse({
            callbackUrl: 'http://localhost:3000/api/v1/auth/code',
            desktop: desktop ?? undefined,
          }),
      },
      dao: { users: { findBySub } },
    };
  }

  function router(): RequestHandler {
    const r = Router();
    r.get('/', createRequireDesktopUser({ verifierFor: () => ({ verify }) }), (_req, res) => {
      res.json(desktopUserOf(res));
    });
    return r as unknown as RequestHandler;
  }

  const bearer = { authorization: 'Bearer abc.def.ghi' };

  it(`should let a known user's valid token through with their id and name ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), appWith(), 'GET', '/', { headers: bearer });
    expect(result).to.deep.equal({ status: 200, body: { id: 7, displayName: 'Jane Doe' } });
    assert.calledOnceWithExactly(verify, 'abc.def.ghi');
    assert.calledOnceWithExactly(findBySub, 'sub-jane');
  });

  it(`should answer 404 when desktop sign-in is not configured ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), appWith(null), 'GET', '/', { headers: bearer });
    expect(result.status).to.equal(404);
    assert.notCalled(verify);
  });

  it(`should answer 401 without a bearer token ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), appWith(), 'GET', '/');
    expect(result).to.deep.equal({ status: 401, body: { message: 'Sign in required' } });
  });

  it(`should answer 401 for another authorization scheme ${TestTypes.ORCHESTRATION}`, async () => {
    const result = await callRouter(router(), appWith(), 'GET', '/', {
      headers: { authorization: 'Basic abc' },
    });
    expect(result.status).to.equal(401);
  });

  it(`should answer 401 when the token is refused ${TestTypes.ORCHESTRATION}`, async () => {
    verify.rejects(
      Object.assign(new Error('"exp" claim timestamp check failed'), { code: 'ERR_JWT_EXPIRED' }),
    );
    const result = await callRouter(router(), appWith(), 'GET', '/', { headers: bearer });
    expect(result.status).to.equal(401);
  });

  it(`should answer 503 when the issuer cannot be reached ${TestTypes.ORCHESTRATION}`, async () => {
    verify.rejects(new DesktopIssuerUnavailable(new Error('ECONNREFUSED')));
    const result = await callRouter(router(), appWith(), 'GET', '/', { headers: bearer });
    expect(result).to.deep.equal({
      status: 503,
      body: { message: 'The sign-in provider is unavailable' },
    });
  });

  it(`should answer 403 for a user who never signed in to the web app ${TestTypes.ORCHESTRATION}`, async () => {
    findBySub.resolves(null);
    const result = await callRouter(router(), appWith(), 'GET', '/', { headers: bearer });
    expect(result).to.deep.equal({
      status: 403,
      body: { message: 'Sign in to the web app first' },
    });
  });
});
