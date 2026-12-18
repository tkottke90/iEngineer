import { resolvePreferences } from '@iracing-engineer/types';
import { z } from 'zod';
import type { User } from '../dao/users.dao.js';
import { IdTokenClaimsSchema } from '../types/auth.js';

/** The identity claims a user is built from. The ID token (at login) and the userinfo response (per request) both carry them. */
export const UserClaimsSchema = IdTokenClaimsSchema.pick({
  sub: true,
  email: true,
  email_verified: true,
  name: true,
  preferred_username: true,
  roles: true,
  groups: true,
});

export type UserClaims = z.infer<typeof UserClaimsSchema>;

/**
 * A user as the API presents it. Identity comes from the OIDC claims, which are the source of truth and are never
 * stored; the database supplies only what the app owns.
 */
export const UserDTOSchema = z.object({
  id: z.number(),
  sub: z.string(),
  /** Names the user in overlay URLs (SHA-256 of the sub, 16 hex characters). */
  publicId: z.string(),
  /** The name others see: the one the user chose, else `signInName` (Docs/Specs/preferences.md §1). */
  displayName: z.string(),
  /** The name from the sign-in: the `name` claim, else `preferred_username`, else the stored name. */
  signInName: z.string(),
  username: z.string().nullable(),
  email: z.email().nullable(),
  emailVerified: z.boolean(),
  roles: z.array(z.string()),
  groups: z.array(z.string()),
  iracingId: z.string().nullable(),
  /** The driver name seen with the iRacing account. */
  iracingName: z.string().nullable(),
  /** The last sighting that could not be linked on its own (Docs/Specs/iracing-account-link.md §4). */
  iracingPending: z
    .object({ id: z.string(), name: z.string().nullable(), reason: z.enum(['different', 'taken']) })
    .nullable(),
  /** Every preference, defaults filled in (`packages/types/src/preferences.ts`). */
  preferences: z.object({
    streaming: z.object({ enabled: z.boolean(), url: z.string().nullable() }),
  }),
  createdAt: z.date(),
  updatedAt: z.date(),
});

export type UserDTO = z.infer<typeof UserDTOSchema>;

/** The name to show for the user: the `name` claim, else `preferred_username`. */
export function displayNameOf(claims: UserClaims): string | undefined {
  return claims.name || claims.preferred_username || undefined;
}

/** Joins the user's record with their current claims. `user` must be the record for `claims.sub`. */
export function toUserDTO(user: User, claims: UserClaims): UserDTO {
  return {
    id: user.id,
    sub: claims.sub,
    publicId: user.publicId,
    // The stored name only covers a token that carries neither name claim.
    ...accountFieldsOf(user, displayNameOf(claims) ?? user.displayName),
    username: claims.preferred_username ?? null,
    email: claims.email ?? null,
    emailVerified: claims.email_verified ?? false,
    roles: claims.roles,
    groups: claims.groups,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/**
 * What the user owns in the database, as the API presents it: the name others see, the preferences and the iRacing
 * account. `signInName` comes from the claims, which a handler reads from `req.user`.
 */
export function accountFieldsOf(
  user: User,
  signInName: string,
): Pick<
  UserDTO,
  'displayName' | 'signInName' | 'preferences' | 'iracingId' | 'iracingName' | 'iracingPending'
> {
  return {
    displayName: user.chosenName ?? signInName,
    signInName,
    preferences: resolvePreferences(user.preferences),
    ...iracingFieldsOf(user),
  };
}

/** The name other users see for a stored user: the one they chose, else the one stored at their first sign-in. */
export const shownNameOf = (user: Pick<User, 'chosenName' | 'displayName'>): string =>
  user.chosenName ?? user.displayName;

/** The user's iRacing account and pending sighting, as the API presents them. */
export function iracingFieldsOf(
  user: User,
): Pick<UserDTO, 'iracingId' | 'iracingName' | 'iracingPending'> {
  const reason = user.iracingPendingReason;
  return {
    iracingId: user.iracing_id,
    iracingName: user.iracingName,
    iracingPending:
      user.iracingPendingId && (reason === 'different' || reason === 'taken')
        ? { id: user.iracingPendingId, name: user.iracingPendingName, reason }
        : null,
  };
}
