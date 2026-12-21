import { generateKeyPairSync, sign } from 'node:crypto';

/** A key pair standing in for a Discord application's, with its public key in Discord's hex form. */
export function testApplicationKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'jwk' }).x!;
  return {
    publicKeyHex: Buffer.from(x, 'base64url').toString('hex'),
    /** The signature and timestamp Discord would send with this body. */
    sign: (body: Buffer, timestamp = '1700000000') => ({
      signature: sign(null, Buffer.concat([Buffer.from(timestamp), body]), privateKey).toString(
        'hex',
      ),
      timestamp,
    }),
  };
}
