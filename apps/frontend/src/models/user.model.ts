import { resolvePreferences, type Preferences } from '@iracing-engineer/types';

/** The avatar's tile colour: the theme's chip colours, which mark identity rather than state. */
export type UserTile = 'grey' | 'blue' | 'rust';

const TILES: UserTile[] = ['grey', 'blue', 'rust'];

/**
 * An iRacing account seen on the user's desktop client that could not be linked on its own
 * (Docs/Specs/iracing-account-link.md §4): the user has another one (`different`), or another user has it (`taken`).
 */
export interface IracingPending {
  id: string;
  name: string | null;
  reason: 'different' | 'taken';
}

/** The fields of `GET /api/v1/auth/me` (the server's UserDTO) the app reads. */
interface UserResponse {
  id?: number;
  sub: string;
  displayName: string;
  email: string | null;
  iracingId?: string | null;
  iracingName?: string | null;
  iracingPending?: IracingPending | null;
  /** The OIDC groups in the user's token. */
  groups?: string[];
  /** The name from the sign-in; `displayName` is the one the user chose, if any (Docs/Specs/preferences.md §1). */
  signInName?: string;
  /** Read against the defaults: an older server sends none. */
  preferences?: unknown;
}

const optionalString = (v: unknown) => v === null || v === undefined || typeof v === 'string';

function isPending(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    optionalString(p.name) &&
    (p.reason === 'different' || p.reason === 'taken')
  );
}

function isUserResponse(value: unknown): value is UserResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sub === 'string' &&
    typeof v.displayName === 'string' &&
    optionalString(v.email) &&
    optionalString(v.iracingId) &&
    optionalString(v.iracingName) &&
    isPending(v.iracingPending) &&
    (v.id === undefined || typeof v.id === 'number') &&
    (v.signInName === undefined || typeof v.signInName === 'string') &&
    (v.groups === undefined ||
      (Array.isArray(v.groups) && v.groups.every((g) => typeof g === 'string')))
  );
}

/** The signed-in user, with the helpers that present them. */
export class User {
  /** The server's user id; null when the server did not say (an older server). */
  readonly id: number | null;
  readonly sub: string;
  readonly displayName: string;
  readonly email: string | null;
  /** Null until the user configures it. */
  readonly iracingId: string | null;
  /** The driver name seen with the iRacing account. */
  readonly iracingName: string | null;
  /** A sighting waiting for the user to link it or dismiss it. */
  readonly iracingPending: IracingPending | null;
  /** The OIDC groups the user is in: who they can share overlays and styles with. */
  readonly groups: readonly string[];
  /** The name from the sign-in; differs from `displayName` once the user chose one. */
  readonly signInName: string;
  /** Every preference, defaults filled in. */
  readonly preferences: Preferences;

  constructor({
    id,
    sub,
    displayName,
    email,
    iracingId,
    iracingName,
    iracingPending,
    groups,
    signInName,
    preferences,
  }: UserResponse) {
    this.id = id ?? null;
    this.groups = groups ?? [];
    this.sub = sub;
    this.displayName = displayName.trim();
    this.signInName = signInName?.trim() || this.displayName;
    this.preferences = resolvePreferences(preferences);
    this.email = email ?? null;
    this.iracingId = iracingId?.trim() || null;
    this.iracingName = iracingName?.trim() || null;
    this.iracingPending = iracingPending ?? null;
  }

  /** Validates a `/auth/me` body; throws on anything else. */
  static from(json: unknown): User {
    if (!isUserResponse(json)) throw new Error('Unexpected /api/v1/auth/me response');
    return new User(json);
  }

  /** "Thomas Kottke" → "T. Kottke". A single name (or a username) is shown as it is. */
  get shortName(): string {
    const words = this.displayName.split(/\s+/).filter(Boolean);
    if (words.length < 2) return words[0] ?? '';
    return `${words[0][0].toUpperCase()}. ${words[words.length - 1]}`;
  }

  /** The character on the avatar. */
  get initial(): string {
    return (this.displayName[0] ?? this.email?.[0] ?? '?').toUpperCase();
  }

  /** The same user always gets the same colour. */
  get tile(): UserTile {
    let hash = 0;
    for (const ch of this.sub) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    return TILES[Math.abs(hash) % TILES.length];
  }
}
