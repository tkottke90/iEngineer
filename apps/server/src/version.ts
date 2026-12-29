import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Header the desktop client sends its version in when it registers (Docs/Specs/release-deployment.md §2). */
export const CLIENT_VERSION_HEADER = 'X-Client-Version';
/**
 * Sent as `sign-in` when a person signs in on the client; without it a registration is automatic
 * (Docs/Specs/contracts/desktop-identity.md).
 */
export const REGISTRATION_HEADER = 'X-Registration';

/** The major of `MAJOR.MINOR.PATCH`, or 0 when it is missing or not a version (a client that sends none is refused). */
export function majorOf(version: string | undefined | null): number {
  const match = /^(\d+)\.\d+\.\d+/.exec(version ?? '');
  return match ? Number(match[1]) : 0;
}

/** The version as stored and shown: plain `MAJOR.MINOR.PATCH`, else null (a suffix, a prefix or junk is not kept). */
export function cleanVersion(version: string | undefined | null): string | null {
  return version && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
}

// package.json sits one level above src/ (tsx) and dist/ (compiled), like public/.
const pkg = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8'),
) as { version: string };

/** This server's version: the release version, which the web app it serves shares. */
export const SERVER_VERSION: string = pkg.version;
export const SERVER_MAJOR: number = majorOf(SERVER_VERSION);

/**
 * Only a different major is incompatible (the versioning policy in AGENTS.md); a client without a version counts as
 * major 0.
 */
export function isCompatibleClient(clientVersion: string | undefined | null): boolean {
  return majorOf(clientVersion) === SERVER_MAJOR;
}
