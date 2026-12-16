import { createHash } from 'node:crypto';

/**
 * A user's public id: the first 16 hex characters of SHA-256(sub). It names the user in overlay URLs without publishing
 * their OIDC subject, and never changes because the subject never does. The migration that added it fills existing
 * users with the same expression in SQL (migrations/app/20261216T1945_overlay_public_urls).
 */
export function publicIdOf(sub: string): string {
  return createHash('sha256').update(sub, 'utf8').digest('hex').slice(0, 16);
}
