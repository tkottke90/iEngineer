import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Shared-secret access to the overlay editor (Docs/Specs/overlays.md §10).
 * The operator logs in with HUB_SECRET; the hub sets an HttpOnly cookie
 * holding an expiry and an HMAC of it keyed by the secret. Changing the
 * secret invalidates every cookie.
 */
export const EDITOR_COOKIE = 'ie_auth';
export const EDITOR_COOKIE_TTL_S = 30 * 24 * 60 * 60;
const PLACEHOLDERS = new Set(['', 'change-me']);

/** The configured secret, or null when editing is disabled (unset or placeholder). */
export function editorSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = env.HUB_SECRET?.trim() ?? '';
  return PLACEHOLDERS.has(secret) ? null : secret;
}

/** Constant-time string comparison (hashing first equalises lengths). */
export function secretsMatch(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function mac(secret: string, expiresAt: number): string {
  return createHmac('sha256', secret).update(`ie-editor:${expiresAt}`).digest('hex');
}

/** Cookie value `<expiresAt ms>.<hmac>`. */
export function signEditorCookie(
  secret: string,
  now = Date.now(),
  ttlSeconds = EDITOR_COOKIE_TTL_S,
): string {
  const expiresAt = now + ttlSeconds * 1000;
  return `${expiresAt}.${mac(secret, expiresAt)}`;
}

export function verifyEditorCookie(
  secret: string | null,
  value: string | undefined,
  now = Date.now(),
): boolean {
  if (!secret || !value) return false;
  const [expRaw, sig] = value.split('.');
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || !sig || expiresAt <= now) return false;
  return secretsMatch(sig, mac(secret, expiresAt));
}
