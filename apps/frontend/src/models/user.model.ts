/** The avatar's tile colour: the theme's chip colours, which mark identity rather than state. */
export type UserTile = 'grey' | 'blue' | 'rust';

const TILES: UserTile[] = ['grey', 'blue', 'rust'];

/** The fields of `GET /api/v1/auth/me` (the server's UserDTO) the app reads. */
interface UserResponse {
  sub: string;
  displayName: string;
  email: string | null;
  iracingId?: string | null;
}

const optionalString = (v: unknown) => v === null || v === undefined || typeof v === 'string';

function isUserResponse(value: unknown): value is UserResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sub === 'string' &&
    typeof v.displayName === 'string' &&
    optionalString(v.email) &&
    optionalString(v.iracingId)
  );
}

/** The signed-in user, with the helpers that present them. */
export class User {
  readonly sub: string;
  readonly displayName: string;
  readonly email: string | null;
  /** Null until the user configures it. */
  readonly iracingId: string | null;

  constructor({ sub, displayName, email, iracingId }: UserResponse) {
    this.sub = sub;
    this.displayName = displayName.trim();
    this.email = email ?? null;
    this.iracingId = iracingId?.trim() || null;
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
