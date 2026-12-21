import { createPublicKey, verify } from 'node:crypto';

// Discord signs every interaction it sends to the endpoint (Docs/Specs/discord-core.md §2): Ed25519 over the
// X-Signature-Timestamp header followed by the raw body, checked with the application's public key.

const HEX = /^[0-9a-f]+$/i;

/** True only for a valid signature; anything malformed is false, never a throw. */
export function verifyInteraction(
  publicKeyHex: string,
  signatureHex: string | undefined,
  timestamp: string | undefined,
  body: Buffer,
): boolean {
  if (!signatureHex || !timestamp || !HEX.test(signatureHex) || !HEX.test(publicKeyHex)) {
    return false;
  }
  try {
    const key = createPublicKey({
      key: {
        kty: 'OKP',
        crv: 'Ed25519',
        x: Buffer.from(publicKeyHex, 'hex').toString('base64url'),
      },
      format: 'jwk',
    });
    return verify(
      null,
      Buffer.concat([Buffer.from(timestamp, 'utf8'), body]),
      key,
      Buffer.from(signatureHex, 'hex'),
    );
  } catch {
    return false;
  }
}
