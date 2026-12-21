import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Bot tokens at rest (Docs/Specs/discord-core.md §1): AES-256-GCM with discord.secretKey, stored as
// `v1.<iv>.<tag>.<ciphertext>` in base64url. The version names the scheme, so a later one can sit beside it.

const VERSION = 'v1';
const IV_BYTES = 12;

export function encryptToken(key: Buffer, token: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.');
}

/** The token, or throws when the value is malformed or was sealed with another key. The error never holds the token. */
export function decryptToken(key: Buffer, stored: string): string {
  const [version, iv, tag, ciphertext, ...rest] = stored.split('.');
  if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length) {
    throw new Error('A stored bot token is not in a format this server reads');
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new Error('A stored bot token cannot be decrypted: discord.secretKey has changed?');
  }
}
